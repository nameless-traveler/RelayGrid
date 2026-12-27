import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNull,
  max,
  ne,
  sql,
} from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import {
  activityEvents,
  checkpoints,
  decisionRecords,
  emailRequested,
  notificationDeliveries,
  notificationPreferences,
  outboxEvents,
  readinessChecks,
  workstreams,
  type NotificationReason,
  type NotificationSubject,
} from '../schema.js';

import { findActiveMembershipId } from './active-membership.js';

export interface InboxContext {
  readonly userId: string;
  readonly organizationId: string;
}

/** Where a notification's subject is, so it can be linked to. */
interface SubjectPlace {
  readonly title: string;
  readonly initiativeId: string;
  readonly workstreamId: string | null;
  readonly checkpointId: string | null;
}

export interface InboxEntry {
  readonly id: string;
  readonly reason: NotificationReason;
  readonly eventType: string;
  readonly subject: {
    readonly kind: NotificationSubject;
    readonly id: string;
    /** Null only when nothing says what it was called. */
    readonly title: string | null;
    /** Null when the record was deleted. */
    readonly place: Omit<SubjectPlace, 'title'> | null;
  };
  readonly createdAt: Date;
  readonly readAt: Date | null;
}

export interface NotificationChoices {
  readonly assigned: boolean;
  readonly owner: boolean;
  readonly blockerFinished: boolean;
  readonly email: boolean;
}

/** A change to some of them. */
export type ChoiceChanges = {
  readonly [Name in keyof NotificationChoices]?: boolean | undefined;
};

/**
 * A member's own notifications and choices. Every method answers null when the
 * user is not an active member; nothing reaches another member's rows.
 */
export interface InboxRepository {
  /**
   * Changes whenever something the caller can see may have: a record of the
   * organization, or their own inbox. It says nothing else, and holds the
   * shared outbox counter, so it must not reach a client as it is.
   */
  version(context: InboxContext): Promise<string | null>;
  list(
    context: InboxContext,
    page: { limit: number; before: string | null },
  ): Promise<{
    entries: InboxEntry[];
    unread: number;
    /** The id of the newest one there is; null with none. */
    newest: string | null;
  } | null>;
  /** False when the caller has no such notification. */
  markRead(context: InboxContext, id: string): Promise<boolean | null>;
  /**
   * Marks the notification `upTo` and those delivered before it, so that what
   * arrived unseen stays unread. False when the caller has no such one.
   */
  markAllRead(context: InboxContext, upTo: string): Promise<boolean | null>;
  choices(context: InboxContext): Promise<NotificationChoices | null>;
  /** Changes only what is given, and answers all of them. */
  choose(
    context: InboxContext,
    changes: ChoiceChanges,
  ): Promise<NotificationChoices | null>;
}

const everything: NotificationChoices = {
  assigned: true,
  owner: true,
  blockerFinished: true,
  email: false,
};

const choiceColumns = {
  assigned: notificationPreferences.assigned,
  owner: notificationPreferences.owner,
  blockerFinished: notificationPreferences.blockerFinished,
  email: notificationPreferences.email,
};

const inInbox = (organizationId: string, membershipId: string) =>
  and(
    eq(notificationDeliveries.organizationId, organizationId),
    eq(notificationDeliveries.membershipId, membershipId),
    eq(notificationDeliveries.channel, 'in_app'),
  );

/**
 * The inbox is in order of delivery, the id breaking ties. Not of the outbox
 * id: all organizations share that counter, and an event can be delivered long
 * after a later one. Compared in the database, which keeps microseconds.
 */
const deliveryOrder = sql`(${notificationDeliveries.deliveredAt}, ${notificationDeliveries.id})`;
const orderOf = (id: string) =>
  sql`(select n.delivered_at, n.id from notification_deliveries n where n.id = ${id})`;
const newestFirst = [
  desc(notificationDeliveries.deliveredAt),
  desc(notificationDeliveries.id),
] as const;

/** The records that still exist among the subjects, by id. */
async function findPlaces(
  tx: Transaction,
  organizationId: string,
  subjects: readonly { kind: NotificationSubject; id: string }[],
): Promise<Map<string, SubjectPlace>> {
  const of = (kind: NotificationSubject) =>
    subjects.filter((one) => one.kind === kind).map(({ id }) => id);
  const places = new Map<string, SubjectPlace>();
  const workstreamOfCheckpoint = and(
    eq(workstreams.organizationId, checkpoints.organizationId),
    eq(workstreams.id, checkpoints.workstreamId),
  );
  const add = (rows: (SubjectPlace & { id: string })[]) => {
    for (const { id, ...place } of rows) places.set(id, place);
  };

  if (of('checkpoint').length > 0) {
    add(
      await tx
        .select({
          id: checkpoints.id,
          title: checkpoints.title,
          initiativeId: workstreams.initiativeId,
          workstreamId: sql<string>`${checkpoints.workstreamId}`,
          checkpointId: sql<string>`${checkpoints.id}`,
        })
        .from(checkpoints)
        .innerJoin(workstreams, workstreamOfCheckpoint)
        .where(
          and(
            eq(checkpoints.organizationId, organizationId),
            inArray(checkpoints.id, of('checkpoint')),
          ),
        ),
    );
  }

  if (of('readiness_check').length > 0) {
    add(
      await tx
        .select({
          id: readinessChecks.id,
          title: readinessChecks.title,
          initiativeId: workstreams.initiativeId,
          workstreamId: sql<string>`${checkpoints.workstreamId}`,
          checkpointId: sql<string>`${checkpoints.id}`,
        })
        .from(readinessChecks)
        .innerJoin(
          checkpoints,
          and(
            eq(checkpoints.organizationId, readinessChecks.organizationId),
            eq(checkpoints.id, readinessChecks.checkpointId),
          ),
        )
        .innerJoin(workstreams, workstreamOfCheckpoint)
        .where(
          and(
            eq(readinessChecks.organizationId, organizationId),
            inArray(readinessChecks.id, of('readiness_check')),
          ),
        ),
    );
  }

  if (of('decision').length > 0) {
    add(
      await tx
        .select({
          id: decisionRecords.id,
          title: decisionRecords.title,
          initiativeId: decisionRecords.initiativeId,
          workstreamId: sql<null>`null`,
          checkpointId: sql<null>`null`,
        })
        .from(decisionRecords)
        .where(
          and(
            eq(decisionRecords.organizationId, organizationId),
            inArray(decisionRecords.id, of('decision')),
          ),
        ),
    );
  }

  return places;
}

/** What deleted records were called, from their history (ADR 0006). */
export async function findDeletedTitles(
  tx: Transaction,
  organizationId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();

  const rows = await tx
    .select({
      id: activityEvents.subjectId,
      title: sql<string | null>`${activityEvents.payload}->>'title'`,
    })
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.organizationId, organizationId),
        inArray(activityEvents.subjectId, [...ids]),
        sql`${activityEvents.type} like '%.deleted'`,
      ),
    );

  return new Map(
    rows.flatMap(({ id, title }) => (title ? [[id, title] as const] : [])),
  );
}

export function createInboxRepository(db: Database): InboxRepository {
  /** Runs `work` for the caller's active membership, or answers null. */
  const asMember = <Result>(
    context: InboxContext,
    work: (tx: Transaction, membershipId: string) => Promise<Result>,
  ): Promise<Result | null> =>
    withContext(db, context, async (tx) => {
      const membershipId = await findActiveMembershipId(
        tx,
        context.organizationId,
        context.userId,
      );

      return membershipId ? work(tx, membershipId) : null;
    });

  async function readChoices(
    tx: Transaction,
    organizationId: string,
    membershipId: string,
  ): Promise<NotificationChoices> {
    const [found] = await tx
      .select(choiceColumns)
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.organizationId, organizationId),
          eq(notificationPreferences.membershipId, membershipId),
        ),
      );

    return found ?? everything;
  }

  return {
    version(context) {
      return asMember(context, async (tx, membershipId) => {
        // Counted as well as the newest: an event can commit after a later one.
        const [records] = await tx
          .select({ count: count(), newest: max(outboxEvents.id) })
          .from(outboxEvents)
          .where(
            and(
              eq(outboxEvents.organizationId, context.organizationId),
              ne(outboxEvents.type, emailRequested),
            ),
          );
        const [own] = await tx
          .select({
            count: count(),
            unread: count(
              sql`case when ${notificationDeliveries.readAt} is null then 1 end`,
            ),
          })
          .from(notificationDeliveries)
          .where(inInbox(context.organizationId, membershipId));

        return [records!.count, records!.newest, own!.count, own!.unread].join(
          ':',
        );
      });
    },

    list(context, { limit, before }) {
      const { organizationId } = context;

      return asMember(context, async (tx, membershipId) => {
        const mine = inInbox(organizationId, membershipId);
        const rows = await tx
          .select()
          .from(notificationDeliveries)
          .where(
            before === null
              ? mine
              : and(mine, sql`${deliveryOrder} < ${orderOf(before)}`),
          )
          .orderBy(...newestFirst)
          .limit(limit);
        const places = await findPlaces(
          tx,
          organizationId,
          rows.map((row) => ({ kind: row.subjectType, id: row.subjectId })),
        );
        const titles = await findDeletedTitles(
          tx,
          organizationId,
          rows.map((row) => row.subjectId).filter((id) => !places.has(id)),
        );
        const [{ unread } = { unread: 0 }] = await tx
          .select({ unread: count() })
          .from(notificationDeliveries)
          .where(and(mine, isNull(notificationDeliveries.readAt)));
        const [latest] = await tx
          .select({ id: notificationDeliveries.id })
          .from(notificationDeliveries)
          .where(mine)
          .orderBy(...newestFirst)
          .limit(1);

        return {
          unread,
          newest: latest?.id ?? null,
          entries: rows.map((row) => {
            const found = places.get(row.subjectId);

            return {
              id: row.id,
              reason: row.reason,
              eventType: row.eventType,
              subject: {
                kind: row.subjectType,
                id: row.subjectId,
                title: found?.title ?? titles.get(row.subjectId) ?? null,
                place: found
                  ? {
                      initiativeId: found.initiativeId,
                      workstreamId: found.workstreamId,
                      checkpointId: found.checkpointId,
                    }
                  : null,
              },
              createdAt: row.deliveredAt,
              readAt: row.readAt,
            };
          }),
        };
      });
    },

    markRead(context, id) {
      return asMember(context, async (tx, membershipId) => {
        const mine = and(
          inInbox(context.organizationId, membershipId),
          eq(notificationDeliveries.id, id),
        );
        // The first time it was read is the one kept.
        const result = await tx
          .update(notificationDeliveries)
          .set({
            readAt: sql`coalesce(${notificationDeliveries.readAt}, now())`,
          })
          .where(mine);

        return (result.rowCount ?? 0) > 0;
      });
    },

    markAllRead(context, upTo) {
      return asMember(context, async (tx, membershipId) => {
        const mine = inInbox(context.organizationId, membershipId);
        const [marker] = await tx
          .select({ id: notificationDeliveries.id })
          .from(notificationDeliveries)
          .where(and(mine, eq(notificationDeliveries.id, upTo)));

        if (!marker) return false;

        await tx
          .update(notificationDeliveries)
          .set({ readAt: sql`now()` })
          .where(
            and(
              mine,
              isNull(notificationDeliveries.readAt),
              sql`${deliveryOrder} <= ${orderOf(upTo)}`,
            ),
          );

        return true;
      });
    },

    choices(context) {
      return asMember(context, (tx, membershipId) =>
        readChoices(tx, context.organizationId, membershipId),
      );
    },

    choose(context, changes) {
      const { organizationId } = context;

      return asMember(context, async (tx, membershipId) => {
        await tx
          .insert(notificationPreferences)
          .values({ organizationId, membershipId, ...changes })
          .onConflictDoUpdate({
            target: [
              notificationPreferences.organizationId,
              notificationPreferences.membershipId,
            ],
            set: { ...changes, updatedAt: sql`now()` },
          });

        return readChoices(tx, organizationId, membershipId);
      });
    },
  };
}
