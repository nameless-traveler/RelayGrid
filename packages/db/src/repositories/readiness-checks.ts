import { and, asc, desc, eq, gt, inArray, or } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import {
  activityEvents,
  checkpoints,
  memberships,
  readinessChecks,
  users,
  type ReadinessOutcome,
} from '../schema.js';

import { eventsBefore, eventTimeMicros } from './activity.js';
import {
  createOwnedRecordRepository,
  type Evidence,
  type OwnedRecord,
  type RecordContext,
  type RecordPage,
  type RecordRepository,
} from './owned-records.js';
import { changeTime, lockRow } from './row-lock.js';

export interface ReadinessCheck extends OwnedRecord, Evidence {
  readonly checkpointId: string;
  readonly outcome: ReadinessOutcome;
}

export type ReadinessCheckCommand = 'pass' | 'fail' | 'reset';

/** The `[title, id]` of a check. */
export type ReadinessCheckKey = readonly [title: string, id: string];

/** One review of a check, as its activity row holds it. */
export interface ReadinessReview {
  readonly id: string;
  /** The activity type, such as `readiness_check.passed`. */
  readonly type: string;
  readonly payload: Record<string, unknown>;
  /** The user behind the acting membership, which stays after removal. */
  readonly reviewerUserId: string;
  readonly reviewerName: string;
  readonly reviewerEmail: string;
  readonly createdAt: Date;
  /** The exact time, for the cursor (see the activity repository). */
  readonly createdAtMicros: number;
}

/** The `[createdAtMicros, id]` of a review. */
export type ReadinessReviewKey = readonly [createdAtMicros: number, id: string];

export interface ReadinessCheckRepository extends RecordRepository<
  ReadinessCheck,
  ReadinessCheckCommand,
  ReadinessCheckKey
> {
  /**
   * Who passed, failed, or reset a check, newest first, or null when there is
   * no such check. Every reviewer is named: the caller decides who may see it.
   */
  listReviews(
    context: RecordContext,
    checkId: string,
    page: RecordPage<ReadinessReviewKey>,
  ): Promise<readonly ReadinessReview[] | null>;
}

function selectChecks(tx: Transaction) {
  return tx
    .select({
      id: readinessChecks.id,
      checkpointId: readinessChecks.checkpointId,
      title: readinessChecks.title,
      outcome: readinessChecks.outcome,
      testedVersion: readinessChecks.testedVersion,
      testedNote: readinessChecks.testedNote,
      ownerUserId: memberships.userId,
      createdAt: readinessChecks.createdAt,
      updatedAt: readinessChecks.updatedAt,
    })
    .from(readinessChecks)
    .leftJoin(
      memberships,
      and(
        eq(memberships.organizationId, readinessChecks.organizationId),
        eq(memberships.id, readinessChecks.ownerMembershipId),
      ),
    );
}

const one = (organizationId: string, id: string) =>
  and(
    eq(readinessChecks.organizationId, organizationId),
    eq(readinessChecks.id, id),
  );

/**
 * The readiness checks of checkpoints, listed by title then id. An outcome may
 * be recorded over another (a failed check passes after a fix), so no command
 * is refused.
 */
export function createReadinessCheckRepository(
  db: Database,
): ReadinessCheckRepository {
  const records = createOwnedRecordRepository<
    ReadinessCheck,
    ReadinessOutcome,
    ReadinessCheckCommand,
    ReadinessCheckKey
  >(db, {
    subject: 'readiness_check',
    idKey: 'checkId',
    parentKey: 'checkpointId',
    statusKey: 'outcome',
    finished: ['passed'],
    fields: ['title', 'ownerUserId'],
    commands: {
      pass: {
        from: ['pending', 'failed'],
        already: ['passed'],
        to: 'passed',
        event: 'readiness_check.passed',
        recordsEvidence: true,
      },
      fail: {
        from: ['pending', 'passed'],
        already: ['failed'],
        to: 'failed',
        event: 'readiness_check.failed',
        recordsEvidence: true,
      },
      reset: {
        from: ['passed', 'failed'],
        already: ['pending'],
        to: 'pending',
        event: 'readiness_check.reset',
      },
    },
    async parentExists(tx, organizationId, checkpointId) {
      const rows = await tx
        .select({ id: checkpoints.id })
        .from(checkpoints)
        .where(
          and(
            eq(checkpoints.organizationId, organizationId),
            eq(checkpoints.id, checkpointId),
          ),
        );

      return rows.length > 0;
    },
    async select(tx, organizationId, id, lock) {
      if (lock) {
        await lockRow(tx, readinessChecks, one(organizationId, id)!);
      }
      const [row] = await selectChecks(tx).where(one(organizationId, id));

      return row;
    },
    selectPage(tx, organizationId, checkpointId, { limit, after }) {
      return selectChecks(tx)
        .where(
          and(
            eq(readinessChecks.organizationId, organizationId),
            eq(readinessChecks.checkpointId, checkpointId),
            after
              ? or(
                  gt(readinessChecks.title, after[0]),
                  and(
                    eq(readinessChecks.title, after[0]),
                    gt(readinessChecks.id, after[1]),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(asc(readinessChecks.title), asc(readinessChecks.id))
        .limit(limit);
    },
    async insert(tx, row) {
      await tx.insert(readinessChecks).values({
        id: row.id,
        organizationId: row.organizationId,
        checkpointId: row.parentId,
        title: row.title,
        ownerMembershipId: row.ownerMembershipId ?? null,
      });
    },
    async write(tx, organizationId, id, values) {
      const { title, ownerMembershipId, status, testedVersion, testedNote } =
        values;

      await tx
        .update(readinessChecks)
        .set({
          ...(title !== undefined ? { title } : {}),
          ...(ownerMembershipId !== undefined ? { ownerMembershipId } : {}),
          ...(status ? { outcome: status } : {}),
          ...(testedVersion !== undefined ? { testedVersion } : {}),
          ...(testedNote !== undefined ? { testedNote } : {}),
          updatedAt: changeTime(readinessChecks.updatedAt),
        })
        .where(one(organizationId, id));
    },
    async delete(tx, organizationId, id) {
      await tx.delete(readinessChecks).where(one(organizationId, id));
    },
  });

  return {
    ...records,
    listReviews(context, checkId, { limit, after }) {
      const { organizationId } = context;

      return withContext(db, context, async (tx) => {
        const [check] = await tx
          .select({ id: readinessChecks.id })
          .from(readinessChecks)
          .where(one(organizationId, checkId));

        if (!check) {
          return null;
        }

        return tx
          .select({
            id: activityEvents.id,
            type: activityEvents.type,
            payload: activityEvents.payload,
            reviewerUserId: memberships.userId,
            reviewerName: users.name,
            reviewerEmail: users.email,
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
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(
            and(
              eq(activityEvents.organizationId, organizationId),
              eq(activityEvents.subjectType, 'readiness_check'),
              eq(activityEvents.subjectId, checkId),
              inArray(activityEvents.type, [
                'readiness_check.passed',
                'readiness_check.failed',
                'readiness_check.reset',
              ]),
              after ? eventsBefore(after) : undefined,
            ),
          )
          .orderBy(desc(activityEvents.createdAt), desc(activityEvents.id))
          .limit(limit);
      });
    },
  };
}
