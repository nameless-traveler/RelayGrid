import { and, asc, eq, gt, or, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import type { Transaction } from '../context.js';
import {
  checkpoints,
  memberships,
  readinessChecks,
  type ReadinessOutcome,
} from '../schema.js';

import {
  createOwnedRecordRepository,
  type Evidence,
  type OwnedRecord,
  type RecordRepository,
} from './owned-records.js';

export interface ReadinessCheck extends OwnedRecord, Evidence {
  readonly checkpointId: string;
  readonly outcome: ReadinessOutcome;
}

export type ReadinessCheckCommand = 'pass' | 'fail' | 'reset';

/** The `[title, id]` of a check. */
export type ReadinessCheckKey = readonly [title: string, id: string];

export type ReadinessCheckRepository = RecordRepository<
  ReadinessCheck,
  ReadinessCheckCommand,
  ReadinessCheckKey
>;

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
  return createOwnedRecordRepository(db, {
    subject: 'readiness_check',
    idKey: 'checkId',
    parentKey: 'checkpointId',
    statusKey: 'outcome',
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
      const query = selectChecks(tx).where(one(organizationId, id));
      const [row] = lock
        ? await query.for('update', { of: readinessChecks })
        : await query;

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
          updatedAt: sql`now()`,
        })
        .where(one(organizationId, id));
    },
    async delete(tx, organizationId, id) {
      await tx.delete(readinessChecks).where(one(organizationId, id));
    },
  });
}
