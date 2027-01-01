import { randomUUID } from 'node:crypto';

import { and, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import {
  activityEvents,
  checkpointAssignees,
  checkpoints,
  decisionRecords,
  emailRequested,
  dependencyEdges,
  memberships,
  notificationDeliveries,
  notificationPreferences,
  organizations,
  outboxEvents,
  readinessChecks,
  type NotificationReason,
  type NotificationSubject,
  users,
} from '../schema.js';
import { findDeletedTitles } from './inbox.js';

/** Who an event concerns; the rules in `packages/domain` name them. */
export type NotificationAudience =
  | { readonly kind: 'assignees'; readonly checkpointId: string }
  | {
      readonly kind: 'waiting_on';
      readonly checkpointId: string;
      /** It was cancelled, not finished. */
      readonly cancelled?: boolean;
    }
  | {
      readonly kind: 'owner';
      readonly record: 'readiness_check' | 'decision';
      readonly id: string;
      /** The record is gone; its last owner is read from its history. */
      readonly deleted?: boolean;
    }
  // Who the change in this history row took off, if they are still off.
  | {
      readonly kind: 'unassigned';
      readonly checkpointId: string;
      readonly activityId: string;
    }
  | {
      readonly kind: 'former_owner';
      readonly record: 'readiness_check' | 'decision';
      readonly id: string;
      readonly activityId: string;
    };

export interface NotifiedEvent {
  readonly id: number;
  readonly organizationId: string;
  readonly actorUserId: string | null;
  readonly type: string;
}

/** Told in the app only, never by email: work that was taken from a member. */
const inAppOnly = [
  'unassigned',
  'no_longer_owner',
  'blocker_cancelled',
] as const satisfies readonly NotificationReason[];

type EmailedReason = Exclude<NotificationReason, (typeof inAppOnly)[number]>;

const isEmailed = (reason: NotificationReason): reason is EmailedReason =>
  !(inAppOnly as readonly NotificationReason[]).includes(reason);

/** What an email tells a member: nothing that is not their own. */
export interface EmailReminder {
  readonly to: string;
  readonly reason: EmailedReason;
  /** The record's title; null when it cannot be found. */
  readonly title: string | null;
  readonly organizationSlug: string;
}

/** Resolves once the mail server has the message; rejects to be retried. */
export type SendReminder = (reminder: EmailReminder) => Promise<void>;

export { emailRequested };

/** A reminder that could not be sent for this long is dropped. */
const reminderLifetimeMilliseconds = 24 * 60 * 60 * 1000;

export interface NotificationRepository {
  /**
   * Records an in-app notification for each active member the audiences name,
   * except whoever caused the event. Repeating it changes nothing. Answers how
   * many members the event concerns.
   *
   * For each new one whose member turned email on, an `emailRequested` event
   * goes into the outbox in the same transaction. So who is emailed is settled
   * here, once, however long sending then takes.
   */
  notify(
    event: NotifiedEvent,
    audiences: readonly NotificationAudience[],
  ): Promise<number>;

  /**
   * Emails one notification, unless it went already, or its member has since
   * left or turned that off. `expired` when it is too old to be worth sending.
   * Rejects, recording nothing, when the send does.
   */
  remind(
    organizationId: string,
    notificationId: string,
    send: SendReminder,
  ): Promise<'sent' | 'skipped' | 'expired'>;
}

interface Recipient {
  readonly membershipId: string;
  readonly userId: string;
  readonly reason: NotificationReason;
  readonly subjectType: NotificationSubject;
  readonly subjectId: string;
}

async function assigneesOf(
  tx: Transaction,
  organizationId: string,
  checkpointIds: readonly string[],
) {
  return tx
    .select({
      membershipId: memberships.id,
      userId: memberships.userId,
      checkpointId: checkpointAssignees.checkpointId,
    })
    .from(checkpointAssignees)
    .innerJoin(
      memberships,
      and(
        eq(memberships.organizationId, checkpointAssignees.organizationId),
        eq(memberships.id, checkpointAssignees.membershipId),
      ),
    )
    .where(
      and(
        eq(checkpointAssignees.organizationId, organizationId),
        inArray(checkpointAssignees.checkpointId, [...checkpointIds]),
        isNull(memberships.removedAt),
      ),
    );
}

/**
 * Who owned a record that no longer exists: the last owner its history set.
 * Outbox payloads never name a user, and the activity rows outlive the record
 * (ADR 0006).
 */
async function formerOwnerOf(
  tx: Transaction,
  organizationId: string,
  { record, id }: { record: string; id: string },
): Promise<string | null> {
  const owner = sql<string | null>`case
    when ${activityEvents.type} = ${`${record}.created`}
      then ${activityEvents.payload}->>'ownerUserId'
    else ${activityEvents.payload}->'changes'->'ownerUserId'->>'to'
  end`;
  const [latest] = await tx
    .select({ owner })
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.organizationId, organizationId),
        eq(activityEvents.subjectType, record),
        eq(activityEvents.subjectId, id),
        sql`(${activityEvents.type} = ${`${record}.created`}
          or ${activityEvents.payload}->'changes' ? 'ownerUserId')`,
      ),
    )
    .orderBy(desc(activityEvents.createdAt), desc(activityEvents.id))
    .limit(1);

  return latest?.owner ?? null;
}

async function ownerOf(
  tx: Transaction,
  organizationId: string,
  audience: Extract<NotificationAudience, { kind: 'owner' }>,
) {
  const who = { membershipId: memberships.id, userId: memberships.userId };

  if (audience.deleted) {
    const userId = await formerOwnerOf(tx, organizationId, audience);

    if (!userId) return [];
    return tx
      .select(who)
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.userId, userId),
          isNull(memberships.removedAt),
        ),
      );
  }

  const table =
    audience.record === 'decision' ? decisionRecords : readinessChecks;

  return tx
    .select(who)
    .from(table)
    .innerJoin(
      memberships,
      and(
        eq(memberships.organizationId, table.organizationId),
        eq(memberships.id, table.ownerMembershipId),
      ),
    )
    .where(
      and(
        eq(table.organizationId, organizationId),
        eq(table.id, audience.id),
        isNull(memberships.removedAt),
      ),
    );
}

/** The active memberships of these users. */
async function activeMembersOf(
  tx: Transaction,
  organizationId: string,
  userIds: readonly string[],
) {
  if (userIds.length === 0) return [];

  return tx
    .select({ membershipId: memberships.id, userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        inArray(memberships.userId, [...userIds]),
        isNull(memberships.removedAt),
      ),
    );
}

/** What one update of a record changed, from its history row. */
async function changesIn(
  tx: Transaction,
  organizationId: string,
  activityId: string,
  subjectId: string,
) {
  const [row] = await tx
    .select({ payload: activityEvents.payload })
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.organizationId, organizationId),
        eq(activityEvents.id, activityId),
        eq(activityEvents.subjectId, subjectId),
      ),
    );

  return (row?.payload['changes'] ?? {}) as {
    readonly assigneeUserIds?: { from: string[]; to: string[] };
    readonly ownerUserId?: { from: string | null; to: string | null };
  };
}

/** Those a change took off a checkpoint who are not on it again. */
async function unassignedFrom(
  tx: Transaction,
  organizationId: string,
  audience: Extract<NotificationAudience, { kind: 'unassigned' }>,
) {
  const { assigneeUserIds } = await changesIn(
    tx,
    organizationId,
    audience.activityId,
    audience.checkpointId,
  );
  const removed = (assigneeUserIds?.from ?? []).filter(
    (userId) => !assigneeUserIds!.to.includes(userId),
  );
  const back = new Set(
    (await assigneesOf(tx, organizationId, [audience.checkpointId])).map(
      ({ userId }) => userId,
    ),
  );

  return activeMembersOf(
    tx,
    organizationId,
    removed.filter((userId) => !back.has(userId)),
  );
}

/** Who a change took a record from, unless it is theirs again. */
async function ownerBefore(
  tx: Transaction,
  organizationId: string,
  {
    record,
    id,
    activityId,
  }: { record: string; id: string; activityId: string },
) {
  const { ownerUserId } = await changesIn(tx, organizationId, activityId, id);
  const from = ownerUserId?.from;

  if (!from) return [];

  const now = await ownerOf(tx, organizationId, {
    kind: 'owner',
    record: record as 'readiness_check' | 'decision',
    id,
  });

  return now.some(({ userId }) => userId === from)
    ? []
    : activeMembersOf(tx, organizationId, [from]);
}

/** The members one audience names, as the records stand now. */
async function recipientsOf(
  tx: Transaction,
  organizationId: string,
  audience: NotificationAudience,
): Promise<Recipient[]> {
  if (audience.kind === 'owner') {
    const owners = await ownerOf(tx, organizationId, audience);

    return owners.map((owner) => ({
      ...owner,
      reason: 'owner',
      subjectType: audience.record,
      subjectId: audience.id,
    }));
  }

  if (audience.kind === 'former_owner') {
    const owners = await ownerBefore(tx, organizationId, audience);

    return owners.map((owner) => ({
      ...owner,
      reason: 'no_longer_owner',
      subjectType: audience.record,
      subjectId: audience.id,
    }));
  }

  if (audience.kind === 'unassigned') {
    const removed = await unassignedFrom(tx, organizationId, audience);

    return removed.map((member) => ({
      ...member,
      reason: 'unassigned',
      subjectType: 'checkpoint',
      subjectId: audience.checkpointId,
    }));
  }

  if (audience.kind === 'assignees') {
    const found = await assigneesOf(tx, organizationId, [
      audience.checkpointId,
    ]);

    return found.map(({ membershipId, userId, checkpointId }) => ({
      membershipId,
      userId,
      reason: 'assigned',
      subjectType: 'checkpoint',
      subjectId: checkpointId,
    }));
  }

  // The open checkpoints that depend on the finished or cancelled one.
  const waiting = await tx
    .select({ id: checkpoints.id })
    .from(dependencyEdges)
    .innerJoin(
      checkpoints,
      and(
        eq(checkpoints.organizationId, dependencyEdges.organizationId),
        eq(checkpoints.id, dependencyEdges.toCheckpointId),
      ),
    )
    .where(
      and(
        eq(dependencyEdges.organizationId, organizationId),
        eq(dependencyEdges.fromCheckpointId, audience.checkpointId),
        notInArray(checkpoints.status, ['completed', 'cancelled']),
      ),
    )
    .orderBy(checkpoints.id);
  const found =
    waiting.length === 0
      ? []
      : await assigneesOf(
          tx,
          organizationId,
          waiting.map(({ id }) => id),
        );

  return found.map(({ membershipId, userId, checkpointId }) => ({
    membershipId,
    userId,
    reason: audience.cancelled ? 'blocker_cancelled' : 'blocker_finished',
    subjectType: 'checkpoint',
    subjectId: checkpointId,
  }));
}

/** What members turned off or on; most members have no row. */
async function choicesOf(tx: Transaction, organizationId: string) {
  const rows = await tx
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.organizationId, organizationId));
  const off = new Map(
    rows.map((row) => [
      row.membershipId,
      new Set<NotificationReason>([
        ...(row.assigned ? [] : (['assigned', 'unassigned'] as const)),
        ...(row.owner ? [] : (['owner', 'no_longer_owner'] as const)),
        ...(row.blockerFinished
          ? []
          : (['blocker_finished', 'blocker_cancelled'] as const)),
      ]),
    ]),
  );
  const email = new Set(
    rows.filter((row) => row.email).map((row) => row.membershipId),
  );

  return { off, email };
}

async function titleOf(
  tx: Transaction,
  organizationId: string,
  subjectType: NotificationSubject,
  subjectId: string,
): Promise<string | null> {
  const table = {
    checkpoint: checkpoints,
    readiness_check: readinessChecks,
    decision: decisionRecords,
  }[subjectType];
  const [found] = await tx
    .select({ title: table.title })
    .from(table)
    .where(
      and(eq(table.organizationId, organizationId), eq(table.id, subjectId)),
    );

  if (found) return found.title;

  const deleted = await findDeletedTitles(tx, organizationId, [subjectId]);

  return deleted.get(subjectId) ?? null;
}

/**
 * Writes notifications under the context of the event's organization and no
 * user (ADR 0008), so row-level security limits every read to that
 * organization. `db` is the runtime role's.
 */
export function createNotificationRepository(
  db: Database,
): NotificationRepository {
  return {
    notify(event, audiences) {
      const { organizationId } = event;

      return withContext(db, { organizationId }, async (tx) => {
        // One each, however many ways an event concerns them: the first wins.
        const byMember = new Map<string, Recipient>();
        const { off, email } = await choicesOf(tx, organizationId);

        for (const audience of audiences) {
          for (const found of await recipientsOf(
            tx,
            organizationId,
            audience,
          )) {
            if (found.userId === event.actorUserId) continue;
            // Before the one-each rule, so another reason can still apply.
            if (off.get(found.membershipId)?.has(found.reason)) continue;
            if (!byMember.has(found.membershipId)) {
              byMember.set(found.membershipId, found);
            }
          }
        }

        for (const recipient of byMember.values()) {
          const id = randomUUID();
          const added = await tx
            .insert(notificationDeliveries)
            .values({
              id,
              organizationId,
              membershipId: recipient.membershipId,
              outboxEventId: event.id,
              channel: 'in_app',
              eventType: event.type,
              reason: recipient.reason,
              subjectType: recipient.subjectType,
              subjectId: recipient.subjectId,
            })
            // No conflict target: naming one would need the right to read.
            .onConflictDoNothing();

          if (
            added.rowCount === 1 &&
            email.has(recipient.membershipId) &&
            isEmailed(recipient.reason)
          ) {
            await tx.insert(outboxEvents).values({
              organizationId,
              actorUserId: null,
              type: emailRequested,
              payload: { notificationId: id },
            });
          }
        }

        return byMember.size;
      });
    },

    remind(organizationId, notificationId, send) {
      // The claim is kept only if the send succeeds, so it goes once, unless
      // the process dies between the mail server taking it and the commit.
      return withContext(db, { organizationId }, async (tx) => {
        const [found] = await tx
          .select({
            notification: notificationDeliveries,
            to: users.email,
            organizationSlug: organizations.slug,
          })
          .from(notificationDeliveries)
          .innerJoin(
            memberships,
            and(
              eq(memberships.organizationId, organizationId),
              eq(memberships.id, notificationDeliveries.membershipId),
              isNull(memberships.removedAt),
            ),
          )
          .innerJoin(users, eq(users.id, memberships.userId))
          .innerJoin(organizations, eq(organizations.id, organizationId))
          .where(
            and(
              eq(notificationDeliveries.organizationId, organizationId),
              eq(notificationDeliveries.id, notificationId),
              eq(notificationDeliveries.channel, 'in_app'),
            ),
          );

        if (!found) return 'skipped';

        const { notification } = found;
        const { reason } = notification;
        const { off, email } = await choicesOf(tx, organizationId);

        if (
          !isEmailed(reason) ||
          !email.has(notification.membershipId) ||
          off.get(notification.membershipId)?.has(reason)
        ) {
          return 'skipped';
        }

        if (
          Date.now() - notification.deliveredAt.getTime() >
          reminderLifetimeMilliseconds
        ) {
          return 'expired';
        }

        const claim = await tx
          .insert(notificationDeliveries)
          .values({
            organizationId,
            membershipId: notification.membershipId,
            outboxEventId: notification.outboxEventId,
            channel: 'email',
            eventType: notification.eventType,
            reason: notification.reason,
            subjectType: notification.subjectType,
            subjectId: notification.subjectId,
          })
          .onConflictDoNothing();

        if (claim.rowCount === 0) return 'skipped';

        await send({
          to: found.to,
          reason,
          title: await titleOf(
            tx,
            organizationId,
            notification.subjectType,
            notification.subjectId,
          ),
          organizationSlug: found.organizationSlug,
        });

        return 'sent';
      });
    },
  };
}
