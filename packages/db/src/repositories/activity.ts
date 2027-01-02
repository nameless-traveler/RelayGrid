import { and, desc, eq, sql } from 'drizzle-orm';
import type { AnyPgColumn, AnyPgTable } from 'drizzle-orm/pg-core';

import type { Database } from '../client.js';
import { withContext } from '../context.js';
import type { EventContext } from '../outbox.js';
import {
  activityEvents,
  attachments,
  checkpoints,
  decisionRecords,
  initiatives,
  memberships,
  readinessChecks,
  users,
  workstreams,
} from '../schema.js';

/** An activity event as seen by a member of its organization. */
export interface ActivityEvent {
  readonly id: string;
  readonly type: string;
  readonly subjectType: string;
  readonly subjectId: string;
  /**
   * What the subject is called today: a record's name or title, a file's name,
   * or a member's name (their email if they have none). `null` when the record
   * is gone or has no name, such as an invitation.
   */
  readonly subjectName: string | null;
  /** The user behind the acting membership, which stays after the member is removed. */
  readonly actorUserId: string;
  readonly payload: Record<string, unknown>;
  readonly createdAt: Date;
}

/**
 * An event with its exact time in microseconds since the epoch. A JavaScript
 * `Date` keeps milliseconds only, and the database stamps events with
 * microseconds, so a cursor made from `createdAt` could skip or repeat rows.
 */
export interface ActivityRow extends ActivityEvent {
  readonly createdAtMicros: number;
}

export type ActivityContext = EventContext;

export interface ActivityListing {
  readonly limit: number;
  /** The `[createdAtMicros, id]` of the last event already seen. */
  readonly after?: readonly [createdAtMicros: number, id: string] | null;
  readonly subjectType?: string | undefined;
  readonly subjectId?: string | undefined;
}

export interface ActivityRepository {
  /**
   * The events of the context's organization, newest first, ordered by time
   * and then id. `after` resumes after an event; the filters narrow by subject.
   * Events are written by the repositories that change things, in the same
   * transaction as the change, so this only reads.
   */
  list(
    context: ActivityContext,
    listing: ActivityListing,
  ): Promise<readonly ActivityRow[]>;
}

/** One column of the event's subject, read from the table that holds it. */
const ofSubject = (table: AnyPgTable, column: AnyPgColumn) =>
  sql`(select ${column} from ${table} where "organization_id" = ${activityEvents.organizationId} and "id" = ${activityEvents.subjectId})`;

/** A dependency and an organization have no name here, nor has an invitation. */
const subjectName = sql<string | null>`case ${activityEvents.subjectType}
  when 'initiative' then ${ofSubject(initiatives, initiatives.name)}
  when 'workstream' then ${ofSubject(workstreams, workstreams.name)}
  when 'checkpoint' then ${ofSubject(checkpoints, checkpoints.title)}
  when 'readiness_check' then ${ofSubject(readinessChecks, readinessChecks.title)}
  when 'decision' then ${ofSubject(decisionRecords, decisionRecords.title)}
  when 'attachment' then ${ofSubject(attachments, attachments.fileName)}
  when 'member' then (
    select coalesce(nullif(trim(${users.name}), ''), ${users.email})
    from ${memberships} inner join ${users} on ${users.id} = ${memberships.userId}
    where ${memberships.organizationId} = ${activityEvents.organizationId}
      and ${memberships.id} = ${activityEvents.subjectId}
  )
end`;

/** The event's time in whole microseconds, for a cursor. */
export const eventTimeMicros =
  sql<string>`(extract(epoch from ${activityEvents.createdAt}) * 1000000)::bigint`.mapWith(
    Number,
  );

/** The events after `[createdAtMicros, id]`, newest first. */
export function eventsBefore(
  after: readonly [createdAtMicros: number, id: string],
) {
  // Exact in whole microseconds: a bigint times an interval is not rounded.
  return sql`(${activityEvents.createdAt}, ${activityEvents.id}) < (timestamptz 'epoch' + ${after[0]}::bigint * interval '1 microsecond', ${after[1]}::uuid)`;
}

export function createActivityRepository(db: Database): ActivityRepository {
  return {
    list(context, { limit, after, subjectType, subjectId }) {
      return withContext(db, context, (tx) =>
        tx
          .select({
            id: activityEvents.id,
            type: activityEvents.type,
            subjectType: activityEvents.subjectType,
            subjectId: activityEvents.subjectId,
            subjectName,
            actorUserId: memberships.userId,
            payload: activityEvents.payload,
            createdAt: activityEvents.createdAt,
            createdAtMicros: eventTimeMicros,
          })
          .from(activityEvents)
          .innerJoin(
            memberships,
            and(
              eq(memberships.organizationId, activityEvents.organizationId),
              eq(memberships.id, activityEvents.actorMembershipId),
            ),
          )
          .where(
            and(
              eq(activityEvents.organizationId, context.organizationId),
              subjectType
                ? eq(activityEvents.subjectType, subjectType)
                : undefined,
              subjectId ? eq(activityEvents.subjectId, subjectId) : undefined,
              after ? eventsBefore(after) : undefined,
            ),
          )
          .orderBy(desc(activityEvents.createdAt), desc(activityEvents.id))
          .limit(limit),
      );
    },
  };
}
