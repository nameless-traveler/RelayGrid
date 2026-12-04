import type { Database } from './client.js';
import { withContext, type Transaction } from './context.js';
import { outboxEvents, outboxEventTypePattern } from './schema.js';

/** A fact about something that just happened, for the relay to deliver later. */
export interface DomainEvent {
  /** Lowercase words joined by dots, such as `initiative.created`. */
  readonly type: string;
  /** What consumers need to react; keep it small and free of secrets. */
  readonly payload?: Record<string, unknown>;
}

/** Collects the events of one use case. Handed to the callback of `withOutbox`. */
export interface EventRecorder {
  record(event: DomainEvent): void;
}

/** Who is acting and in which organization. Events are recorded for both. */
export interface EventContext {
  readonly userId: string;
  readonly organizationId: string;
}

/**
 * Runs a use case in one transaction under the tenant context and writes the
 * events it recorded in that same transaction (ADR 0001). The change and its
 * events commit together or not at all: if the callback throws, or an event
 * cannot be stored, everything the callback did is rolled back. Never publish
 * an event anywhere else from inside a use case.
 *
 *   await withOutbox(db, { userId, organizationId }, async (tx, events) => {
 *     await tx.insert(initiatives).values(...);
 *     events.record({ type: 'initiative.created', payload: { id } });
 *   });
 *
 * Each event is stamped with the context's organization and user, so a use
 * case cannot record one for another tenant or as another user.
 */
export function withOutbox<T>(
  db: Database,
  context: EventContext,
  work: (tx: Transaction, events: EventRecorder) => Promise<T>,
): Promise<T> {
  return withContext(db, context, async (tx) => {
    const pending: DomainEvent[] = [];
    let open = true;

    const events: EventRecorder = {
      record(event) {
        if (!open) {
          throw new Error(
            'An event was recorded after its transaction callback finished.',
          );
        }

        if (!outboxEventTypePattern.test(event.type)) {
          throw new Error(
            `Invalid event type "${event.type}": use lowercase words joined by dots, such as "initiative.created".`,
          );
        }

        pending.push(event);
      },
    };

    try {
      const result = await work(tx, events);

      if (pending.length > 0) {
        await tx.insert(outboxEvents).values(
          pending.map((event) => ({
            organizationId: context.organizationId,
            actorUserId: context.userId,
            type: event.type,
            payload: event.payload ?? {},
          })),
        );
      }

      return result;
    } finally {
      open = false;
    }
  });
}
