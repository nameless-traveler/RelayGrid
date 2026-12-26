import { and, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import {
  activityEvents,
  checkpointAssignees,
  checkpoints,
  decisionRecords,
  dependencyEdges,
  memberships,
  notificationDeliveries,
  notificationPreferences,
  readinessChecks,
  type NotificationReason,
  type NotificationSubject,
} from '../schema.js';

/** Who an event concerns; the rules in `packages/domain` name them. */
export type NotificationAudience =
  | { readonly kind: 'assignees'; readonly checkpointId: string }
  | { readonly kind: 'waiting_on'; readonly checkpointId: string }
  | {
      readonly kind: 'owner';
      readonly record: 'readiness_check' | 'decision';
      readonly id: string;
      /** The record is gone; its last owner is read from its history. */
      readonly deleted?: boolean;
    };

export interface NotifiedEvent {
  readonly id: number;
  readonly organizationId: string;
  readonly actorUserId: string | null;
  readonly type: string;
}

export interface NotificationRepository {
  /**
   * Records an in-app notification for each active member the audiences name,
   * except whoever caused the event. Repeating it changes nothing. Answers how
   * many members the event concerns.
   */
  notify(
    event: NotifiedEvent,
    audiences: readonly NotificationAudience[],
  ): Promise<number>;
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

  // The open checkpoints that depend on the finished one.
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
    reason: 'blocker_finished',
    subjectType: 'checkpoint',
    subjectId: checkpointId,
  }));
}

/** The reasons each member turned off; most members have none. */
async function turnedOff(
  tx: Transaction,
  organizationId: string,
): Promise<Map<string, Set<NotificationReason>>> {
  const rows = await tx
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.organizationId, organizationId));

  return new Map(
    rows.map((row) => [
      row.membershipId,
      new Set<NotificationReason>([
        ...(row.assigned ? [] : ['assigned' as const]),
        ...(row.owner ? [] : ['owner' as const]),
        ...(row.blockerFinished ? [] : ['blocker_finished' as const]),
      ]),
    ]),
  );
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
        const off = await turnedOff(tx, organizationId);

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

        if (byMember.size > 0) {
          await tx
            .insert(notificationDeliveries)
            .values(
              [...byMember.values()].map((recipient) => ({
                organizationId,
                membershipId: recipient.membershipId,
                outboxEventId: event.id,
                channel: 'in_app' as const,
                eventType: event.type,
                reason: recipient.reason,
                subjectType: recipient.subjectType,
                subjectId: recipient.subjectId,
              })),
            )
            // No conflict target: naming one would need the right to read.
            .onConflictDoNothing();
        }

        return byMember.size;
      });
    },
  };
}
