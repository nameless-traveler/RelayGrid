import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm';

import type { Transaction } from '../context.js';
import {
  activityEvents,
  checkpointAssignees,
  checkpoints,
  decisionRecords,
  initiatives,
  memberships,
  readinessChecks,
  workstreams,
  type CheckpointStatus,
  type InitiativeStatus,
} from '../schema.js';
import { changeTime } from './row-lock.js';

/**
 * Work that names a member who left (RG-011). Removing a member takes them off
 * what is unfinished; finished work keeps their name, until it is opened again.
 * Each record's own status says whether it is finished. A workstream has none,
 * so its initiative's says it.
 */
export const finishedInitiativeStatuses: readonly InitiativeStatus[] = [
  'completed',
  'cancelled',
];
export const finishedCheckpointStatuses: readonly CheckpointStatus[] = [
  'completed',
  'cancelled',
];

/** How many records of each kind a member has unfinished. */
export interface UnfinishedWork {
  readonly initiatives: number;
  readonly workstreams: number;
  readonly checkpoints: number;
  readonly readinessChecks: number;
  readonly decisions: number;
}

const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);

/**
 * A statement takes 65,535 parameters at most, and a member can have any
 * number of records, so they are written this many at a time.
 */
const batchSize = 1000;

function batches<Item>(items: readonly Item[]): Item[][] {
  return Array.from(
    { length: Math.ceil(items.length / batchSize) },
    (_, index) => items.slice(index * batchSize, (index + 1) * batchSize),
  );
}

/** The ids of what a member owns or is assigned to that is not finished. */
export async function unfinishedWorkOf(
  tx: Transaction,
  organizationId: string,
  membershipId: string,
): Promise<Record<keyof UnfinishedWork, string[]>> {
  const openInitiative = notInArray(initiatives.status, [
    ...finishedInitiativeStatuses,
  ]);

  return {
    initiatives: ids(
      await tx
        .select({ id: initiatives.id })
        .from(initiatives)
        .where(
          and(
            eq(initiatives.organizationId, organizationId),
            eq(initiatives.ownerMembershipId, membershipId),
            openInitiative,
          ),
        ),
    ),
    workstreams: ids(
      await tx
        .select({ id: workstreams.id })
        .from(workstreams)
        .innerJoin(
          initiatives,
          and(
            eq(initiatives.organizationId, workstreams.organizationId),
            eq(initiatives.id, workstreams.initiativeId),
          ),
        )
        .where(
          and(
            eq(workstreams.organizationId, organizationId),
            eq(workstreams.ownerMembershipId, membershipId),
            openInitiative,
          ),
        ),
    ),
    checkpoints: ids(
      await tx
        .select({ id: checkpoints.id })
        .from(checkpoints)
        .innerJoin(
          checkpointAssignees,
          and(
            eq(checkpointAssignees.organizationId, checkpoints.organizationId),
            eq(checkpointAssignees.checkpointId, checkpoints.id),
          ),
        )
        .where(
          and(
            eq(checkpoints.organizationId, organizationId),
            eq(checkpointAssignees.membershipId, membershipId),
            notInArray(checkpoints.status, [...finishedCheckpointStatuses]),
          ),
        ),
    ),
    readinessChecks: ids(
      await tx
        .select({ id: readinessChecks.id })
        .from(readinessChecks)
        .where(
          and(
            eq(readinessChecks.organizationId, organizationId),
            eq(readinessChecks.ownerMembershipId, membershipId),
            ne(readinessChecks.outcome, 'passed'),
          ),
        ),
    ),
    decisions: ids(
      await tx
        .select({ id: decisionRecords.id })
        .from(decisionRecords)
        .where(
          and(
            eq(decisionRecords.organizationId, organizationId),
            eq(decisionRecords.ownerMembershipId, membershipId),
            eq(decisionRecords.state, 'open'),
          ),
        ),
    ),
  };
}

/** A history row for each record that lost a member. */
async function history(
  tx: Transaction,
  organizationId: string,
  actorMembershipId: string,
  subjectType: string,
  entries: readonly {
    readonly id: string;
    readonly field: 'ownerUserId' | 'assigneeUserIds';
    readonly from: unknown;
    readonly to: unknown;
  }[],
): Promise<void> {
  for (const batch of batches(entries)) {
    await tx.insert(activityEvents).values(
      batch.map(({ id, field, from, to }) => ({
        organizationId,
        actorMembershipId,
        subjectType,
        subjectId: id,
        type: `${subjectType}.updated`,
        payload: { changes: { [field]: { from, to } } },
      })),
    );
  }
}

/** The assignees of each checkpoint, by user id, and which of them have left. */
async function assigneesOf(
  tx: Transaction,
  organizationId: string,
  checkpointIds: readonly string[],
) {
  const rows = await tx
    .select({
      checkpointId: checkpointAssignees.checkpointId,
      membershipId: checkpointAssignees.membershipId,
      userId: memberships.userId,
      removedAt: memberships.removedAt,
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
      ),
    )
    .orderBy(asc(memberships.userId));
  const byCheckpoint = new Map<string, typeof rows>();

  for (const row of rows) {
    const found = byCheckpoint.get(row.checkpointId);

    if (found) found.push(row);
    else byCheckpoint.set(row.checkpointId, [row]);
  }

  return byCheckpoint;
}

/** Takes assignees off checkpoints, with a history row for each checkpoint. */
async function unassignCheckpoints(
  tx: Transaction,
  organizationId: string,
  actorMembershipId: string,
  checkpointIds: readonly string[],
  leaves: (assignee: {
    membershipId: string;
    removedAt: Date | null;
  }) => boolean,
): Promise<void> {
  for (const batch of batches(checkpointIds)) {
    const assignees = await assigneesOf(tx, organizationId, batch);
    const leaving = new Set<string>();
    const entries = [];

    for (const [checkpointId, all] of assignees) {
      const gone = all.filter(leaves);

      if (gone.length === 0) continue;

      for (const one of gone) leaving.add(one.membershipId);

      entries.push({
        id: checkpointId,
        field: 'assigneeUserIds' as const,
        from: all.map((one) => one.userId),
        to: all.filter((one) => !leaves(one)).map((one) => one.userId),
      });
    }

    if (entries.length === 0) continue;

    const changed = entries.map((entry) => entry.id);
    await tx
      .delete(checkpointAssignees)
      .where(
        and(
          eq(checkpointAssignees.organizationId, organizationId),
          inArray(checkpointAssignees.checkpointId, changed),
          inArray(checkpointAssignees.membershipId, [...leaving]),
        ),
      );
    await tx
      .update(checkpoints)
      .set({ updatedAt: sql`now()` })
      .where(
        and(
          eq(checkpoints.organizationId, organizationId),
          inArray(checkpoints.id, changed),
        ),
      );
    await history(tx, organizationId, actorMembershipId, 'checkpoint', entries);
  }
}

/**
 * Takes a leaving member off their unfinished work, with a history row for
 * each record. Call it under `lockMembership`, before their membership ends.
 */
export async function unassignUnfinishedWork(
  tx: Transaction,
  organizationId: string,
  {
    membershipId,
    userId,
    actorMembershipId,
  }: {
    readonly membershipId: string;
    readonly userId: string;
    readonly actorMembershipId: string;
  },
): Promise<void> {
  const work = await unfinishedWorkOf(tx, organizationId, membershipId);
  const ownerless = [
    { subject: 'initiative', table: initiatives, records: work.initiatives },
    { subject: 'workstream', table: workstreams, records: work.workstreams },
    {
      subject: 'readiness_check',
      table: readinessChecks,
      records: work.readinessChecks,
    },
    { subject: 'decision', table: decisionRecords, records: work.decisions },
  ] as const;

  for (const { subject, table, records } of ownerless) {
    for (const batch of batches(records)) {
      await tx
        .update(table)
        .set({
          ownerMembershipId: null,
          // Checks and decisions need this (see `changeTime`).
          updatedAt: changeTime(table.updatedAt),
        })
        .where(
          and(
            eq(table.organizationId, organizationId),
            inArray(table.id, batch),
          ),
        );
    }

    await history(
      tx,
      organizationId,
      actorMembershipId,
      subject,
      records.map((id) => ({
        id,
        field: 'ownerUserId',
        from: userId,
        to: null,
      })),
    );
  }

  await unassignCheckpoints(
    tx,
    organizationId,
    actorMembershipId,
    work.checkpoints,
    (assignee) => assignee.membershipId === membershipId,
  );
}

/** A finished checkpoint that opens again loses the assignees who left. */
export async function releaseFormerAssignees(
  tx: Transaction,
  organizationId: string,
  actorMembershipId: string,
  checkpointId: string,
): Promise<void> {
  await unassignCheckpoints(
    tx,
    organizationId,
    actorMembershipId,
    [checkpointId],
    (assignee) => assignee.removedAt !== null,
  );
}

/** The workstreams of an initiative that opens again lose owners who left. */
export async function releaseFormerWorkstreamOwners(
  tx: Transaction,
  organizationId: string,
  actorMembershipId: string,
  initiativeId: string,
): Promise<void> {
  const owned = await tx
    .select({ id: workstreams.id, userId: memberships.userId })
    .from(workstreams)
    .innerJoin(
      memberships,
      and(
        eq(memberships.organizationId, workstreams.organizationId),
        eq(memberships.id, workstreams.ownerMembershipId),
      ),
    )
    .where(
      and(
        eq(workstreams.organizationId, organizationId),
        eq(workstreams.initiativeId, initiativeId),
        isNotNull(memberships.removedAt),
      ),
    )
    // Waits for an edit in progress, which may be naming another owner.
    .for('update', { of: workstreams });

  for (const batch of batches(ids(owned))) {
    await tx
      .update(workstreams)
      .set({ ownerMembershipId: null, updatedAt: sql`now()` })
      .where(
        and(
          eq(workstreams.organizationId, organizationId),
          inArray(workstreams.id, batch),
        ),
      );
  }
  await history(
    tx,
    organizationId,
    actorMembershipId,
    'workstream',
    owned.map(({ id, userId }) => ({
      id,
      field: 'ownerUserId',
      from: userId,
      to: null,
    })),
  );
}
