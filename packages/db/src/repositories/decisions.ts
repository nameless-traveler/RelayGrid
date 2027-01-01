import { and, asc, eq, gt, or, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import type { Transaction } from '../context.js';
import {
  decisionRecords,
  initiatives,
  memberships,
  type DecisionState,
} from '../schema.js';

import { noDueDateKey } from './checkpoints.js';
import {
  createOwnedRecordRepository,
  type OwnedRecord,
  type RecordRepository,
} from './owned-records.js';
import { changeTime, lockRow } from './row-lock.js';

export interface Decision extends OwnedRecord {
  readonly initiativeId: string;
  readonly state: DecisionState;
  /** A calendar date, `YYYY-MM-DD`. */
  readonly dueDate: string | null;
}

export type DecisionCommand = 'decide' | 'cancel' | 'reopen';

/** `[dueDate, title, id]`, where no due date is {@link noDueDateKey}. */
export type DecisionKey = readonly [dueDate: string, title: string, id: string];

export type DecisionRepository = RecordRepository<
  Decision,
  DecisionCommand,
  DecisionKey
>;

function selectDecisions(tx: Transaction) {
  return tx
    .select({
      id: decisionRecords.id,
      initiativeId: decisionRecords.initiativeId,
      title: decisionRecords.title,
      state: decisionRecords.state,
      dueDate: decisionRecords.dueDate,
      ownerUserId: memberships.userId,
      createdAt: decisionRecords.createdAt,
      updatedAt: decisionRecords.updatedAt,
    })
    .from(decisionRecords)
    .leftJoin(
      memberships,
      and(
        eq(memberships.organizationId, decisionRecords.organizationId),
        eq(memberships.id, decisionRecords.ownerMembershipId),
      ),
    );
}

const one = (organizationId: string, id: string) =>
  and(
    eq(decisionRecords.organizationId, organizationId),
    eq(decisionRecords.id, id),
  );

/**
 * The decisions of initiatives, listed by due date (none last), then title,
 * then id. A decided or cancelled one changes only after `reopen`.
 */
export function createDecisionRepository(db: Database): DecisionRepository {
  return createOwnedRecordRepository(db, {
    subject: 'decision',
    idKey: 'decisionId',
    parentKey: 'initiativeId',
    statusKey: 'state',
    finished: ['decided', 'cancelled'],
    fields: ['title', 'ownerUserId', 'dueDate'],
    commands: {
      decide: {
        from: ['open'],
        already: ['decided'],
        to: 'decided',
        event: 'decision.decided',
      },
      cancel: {
        from: ['open'],
        already: ['cancelled'],
        to: 'cancelled',
        event: 'decision.cancelled',
      },
      reopen: {
        from: ['decided', 'cancelled'],
        already: ['open'],
        to: 'open',
        event: 'decision.reopened',
      },
    },
    async parentExists(tx, organizationId, initiativeId) {
      const rows = await tx
        .select({ id: initiatives.id })
        .from(initiatives)
        .where(
          and(
            eq(initiatives.organizationId, organizationId),
            eq(initiatives.id, initiativeId),
          ),
        );

      return rows.length > 0;
    },
    async select(tx, organizationId, id, lock) {
      if (lock) {
        await lockRow(tx, decisionRecords, one(organizationId, id)!);
      }
      const [row] = await selectDecisions(tx).where(one(organizationId, id));

      return row;
    },
    selectPage(tx, organizationId, initiativeId, { limit, after }) {
      const dueKey = sql`coalesce(${decisionRecords.dueDate}, ${noDueDateKey}::date)`;

      return selectDecisions(tx)
        .where(
          and(
            eq(decisionRecords.organizationId, organizationId),
            eq(decisionRecords.initiativeId, initiativeId),
            after
              ? or(
                  gt(dueKey, sql`${after[0]}::date`),
                  and(
                    sql`${dueKey} = ${after[0]}::date`,
                    gt(decisionRecords.title, after[1]),
                  ),
                  and(
                    sql`${dueKey} = ${after[0]}::date`,
                    eq(decisionRecords.title, after[1]),
                    gt(decisionRecords.id, after[2]),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(
          asc(dueKey),
          asc(decisionRecords.title),
          asc(decisionRecords.id),
        )
        .limit(limit);
    },
    async insert(tx, { parentId, ...row }) {
      await tx
        .insert(decisionRecords)
        .values({ ...row, initiativeId: parentId });
    },
    async write(tx, organizationId, id, { status, ...values }) {
      await tx
        .update(decisionRecords)
        .set({
          ...values,
          ...(status ? { state: status } : {}),
          updatedAt: changeTime(decisionRecords.updatedAt),
        })
        .where(one(organizationId, id));
    },
    async delete(tx, organizationId, id) {
      await tx.delete(decisionRecords).where(one(organizationId, id));
    },
  });
}
