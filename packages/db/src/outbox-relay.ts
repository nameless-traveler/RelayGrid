import { and, asc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';

import type { Database } from './client.js';
import { outboxEvents } from './schema.js';

/** An event as the relay hands it on. */
export interface PendingEvent {
  readonly id: number;
  readonly organizationId: string;
  readonly actorUserId: string | null;
  readonly type: string;
  readonly payload: Record<string, unknown>;
}

export interface RelayBatch {
  /** How many events this batch claimed. */
  readonly claimed: number;
  /** The last one claimed, to continue after; absent when none was. */
  readonly lastId?: number;
  /** Those whose handler threw: they stay pending. */
  readonly failed: readonly { event: PendingEvent; error: unknown }[];
}

export interface OutboxRelay {
  /**
   * Fails unless the table is there and this role may mark events delivered:
   * a connection that only answers is not enough to be ready.
   */
  check(): Promise<void>;
  /**
   * Claims up to `limit` pending events after `after`, hands each to `handle`,
   * and marks those it finished as delivered. Events another relay holds are
   * skipped. Delivery is at least once: `handle` must be safe to repeat.
   * `only` and `except` take or leave one type of event, so that slow work
   * gets a loop of its own.
   */
  deliverBatch(
    handle: (event: PendingEvent) => Promise<void>,
    options: { after: number; limit: number; only?: string; except?: string },
  ): Promise<RelayBatch>;
  /** Deletes events delivered more than 14 days ago; answers how many. */
  prune(): Promise<number>;
}

/** `db` must connect as `relaygrid_relay` (ADR 0008). */
export function createOutboxRelay(db: Database): OutboxRelay {
  return {
    async check() {
      const { rows } = await db.execute<{ ok: boolean }>(
        sql`select has_column_privilege('public.outbox_events', 'delivered_at', 'UPDATE') as ok`,
      );

      if (!rows[0]?.ok) {
        throw new Error('This role cannot mark outbox events delivered');
      }
    },

    deliverBatch(handle, { after, limit, only, except }) {
      // The claim's locks last until this transaction ends.
      return db.transaction(async (tx) => {
        const claimed = await tx
          .select({
            id: outboxEvents.id,
            organizationId: outboxEvents.organizationId,
            actorUserId: outboxEvents.actorUserId,
            type: outboxEvents.type,
            payload: outboxEvents.payload,
          })
          .from(outboxEvents)
          .where(
            and(
              isNull(outboxEvents.deliveredAt),
              gt(outboxEvents.id, after),
              only === undefined ? undefined : eq(outboxEvents.type, only),
              except === undefined ? undefined : ne(outboxEvents.type, except),
            ),
          )
          .orderBy(asc(outboxEvents.id))
          .limit(limit)
          .for('update', { skipLocked: true });
        const delivered: number[] = [];
        const failed: { event: PendingEvent; error: unknown }[] = [];

        for (const event of claimed) {
          try {
            await handle(event);
            delivered.push(event.id);
          } catch (error) {
            failed.push({ event, error });
          }
        }

        if (delivered.length > 0) {
          await tx
            .update(outboxEvents)
            .set({ deliveredAt: sql`now()` })
            .where(inArray(outboxEvents.id, delivered));
        }

        const last = claimed.at(-1);

        return {
          claimed: claimed.length,
          ...(last ? { lastId: last.id } : {}),
          failed,
        };
      });
    },

    async prune() {
      const result = await db
        .delete(outboxEvents)
        .where(sql`${outboxEvents.deliveredAt} < now() - interval '14 days'`);

      return result.rowCount ?? 0;
    },
  };
}
