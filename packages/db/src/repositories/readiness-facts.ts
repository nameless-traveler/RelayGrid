import { and, eq, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import {
  checkpoints,
  decisionRecords,
  dependencyEdges,
  initiatives,
  readinessChecks,
  workstreams,
  type CheckpointStatus,
  type DecisionState,
  type InitiativeStatus,
  type ReadinessOutcome,
} from '../schema.js';

import type { RecordContext } from './owned-records.js';

/*
 * What the readiness rules (packages/domain) read. No owner or assignee is
 * selected, so a summary cannot tell one member about another.
 */

export interface CheckpointReadinessFacts {
  readonly id: string;
  readonly title: string;
  readonly workstreamId: string;
  readonly status: CheckpointStatus;
  readonly dueDate: string | null;
  readonly checks: readonly {
    readonly id: string;
    readonly title: string;
    readonly outcome: ReadinessOutcome;
  }[];
  /** The checkpoints this one depends on. */
  readonly blockers: readonly {
    readonly id: string;
    readonly title: string;
    readonly status: CheckpointStatus;
  }[];
}

export interface InitiativeReadinessFacts {
  readonly id: string;
  readonly name: string;
  readonly status: InitiativeStatus;
  readonly dueDate: string | null;
  readonly checkpoints: readonly CheckpointReadinessFacts[];
  readonly decisions: readonly {
    readonly id: string;
    readonly title: string;
    readonly state: DecisionState;
    readonly dueDate: string | null;
  }[];
}

export interface ReadinessFactsRepository {
  /** The facts about one checkpoint of the context's organization, or null. */
  forCheckpoint(
    context: RecordContext,
    checkpointId: string,
  ): Promise<CheckpointReadinessFacts | null>;
  /** The facts about one initiative and all it holds, or null. */
  forInitiative(
    context: RecordContext,
    initiativeId: string,
  ): Promise<InitiativeReadinessFacts | null>;
}

/**
 * The checkpoints that `selected` picks (a condition on `checkpoints` or its
 * `workstreams`), each with its checks and blockers, in three queries however
 * many there are.
 */
async function loadCheckpoints(
  tx: Transaction,
  organizationId: string,
  selected: SQL,
): Promise<CheckpointReadinessFacts[]> {
  const inWorkstream = and(
    eq(workstreams.organizationId, checkpoints.organizationId),
    eq(workstreams.id, checkpoints.workstreamId),
  );
  const where = and(eq(checkpoints.organizationId, organizationId), selected);

  const rows = await tx
    .select({
      id: checkpoints.id,
      title: checkpoints.title,
      workstreamId: checkpoints.workstreamId,
      status: checkpoints.status,
      dueDate: checkpoints.dueDate,
    })
    .from(checkpoints)
    .innerJoin(workstreams, inWorkstream)
    .where(where);

  const checks = await tx
    .select({
      checkpointId: readinessChecks.checkpointId,
      id: readinessChecks.id,
      title: readinessChecks.title,
      outcome: readinessChecks.outcome,
    })
    .from(readinessChecks)
    .innerJoin(
      checkpoints,
      and(
        eq(checkpoints.organizationId, readinessChecks.organizationId),
        eq(checkpoints.id, readinessChecks.checkpointId),
      ),
    )
    .innerJoin(workstreams, inWorkstream)
    .where(where);

  const blocker = alias(checkpoints, 'blocker');
  const blockers = await tx
    .select({
      checkpointId: dependencyEdges.toCheckpointId,
      id: blocker.id,
      title: blocker.title,
      status: blocker.status,
    })
    .from(dependencyEdges)
    .innerJoin(
      checkpoints,
      and(
        eq(checkpoints.organizationId, dependencyEdges.organizationId),
        eq(checkpoints.id, dependencyEdges.toCheckpointId),
      ),
    )
    .innerJoin(workstreams, inWorkstream)
    .innerJoin(
      blocker,
      and(
        eq(blocker.organizationId, dependencyEdges.organizationId),
        eq(blocker.id, dependencyEdges.fromCheckpointId),
      ),
    )
    .where(where);

  return rows.map((row) => ({
    ...row,
    checks: checks
      .filter((check) => check.checkpointId === row.id)
      .map(({ id, title, outcome }) => ({ id, title, outcome })),
    blockers: blockers
      .filter((edge) => edge.checkpointId === row.id)
      .map(({ id, title, status }) => ({ id, title, status })),
  }));
}

/** Read access for readiness summaries, under row-level security (ADR 0004). */
export function createReadinessFactsRepository(
  db: Database,
): ReadinessFactsRepository {
  return {
    forCheckpoint(context, checkpointId) {
      return withContext(db, context, async (tx) => {
        const [found] = await loadCheckpoints(
          tx,
          context.organizationId,
          eq(checkpoints.id, checkpointId),
        );

        return found ?? null;
      });
    },

    forInitiative(context, initiativeId) {
      const { organizationId } = context;

      return withContext(db, context, async (tx) => {
        const [initiative] = await tx
          .select({
            id: initiatives.id,
            name: initiatives.name,
            status: initiatives.status,
            dueDate: initiatives.dueDate,
          })
          .from(initiatives)
          .where(
            and(
              eq(initiatives.organizationId, organizationId),
              eq(initiatives.id, initiativeId),
            ),
          );

        if (!initiative) {
          return null;
        }

        const decisions = await tx
          .select({
            id: decisionRecords.id,
            title: decisionRecords.title,
            state: decisionRecords.state,
            dueDate: decisionRecords.dueDate,
          })
          .from(decisionRecords)
          .where(
            and(
              eq(decisionRecords.organizationId, organizationId),
              eq(decisionRecords.initiativeId, initiativeId),
            ),
          );

        return {
          ...initiative,
          decisions,
          checkpoints: await loadCheckpoints(
            tx,
            organizationId,
            eq(workstreams.initiativeId, initiativeId),
          ),
        };
      });
    },
  };
}
