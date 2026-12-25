import { and, asc, eq, inArray, ne, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import {
  checkpointAssignees,
  checkpoints,
  decisionRecords,
  dependencyEdges,
  initiatives,
  memberships,
  readinessChecks,
  workstreams,
  type CheckpointStatus,
  type DecisionState,
  type InitiativeStatus,
  type ReadinessOutcome,
} from '../schema.js';

import { assignmentsOf } from './checkpoints.js';
import type { RecordContext } from './owned-records.js';

/*
 * What the readiness rules (packages/domain) read. No owner or assignee is
 * selected for a summary, so it cannot tell one member about another. The
 * delivery map adds assignees, which its route masks.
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

export interface MapCheckpointFacts extends CheckpointReadinessFacts {
  readonly completedAt: Date | null;
  /** Every assignee: the caller decides who may see them. */
  readonly assigneeUserIds: readonly string[];
  readonly blockers: readonly (CheckpointReadinessFacts['blockers'][number] & {
    readonly workstreamId: string;
    readonly initiativeId: string;
  })[];
}

export interface DeliveryMapFacts {
  readonly initiative: Pick<
    InitiativeReadinessFacts,
    'id' | 'name' | 'status' | 'dueDate'
  >;
  readonly workstreams: readonly {
    readonly id: string;
    readonly name: string;
  }[];
  readonly checkpoints: readonly MapCheckpointFacts[];
}

interface InitiativePlace {
  readonly id: string;
  readonly name: string;
  readonly status: InitiativeStatus;
}

export interface MemberWorkFacts {
  /** Those assigned to the member, and those holding a check they own. */
  readonly checkpoints: readonly (CheckpointReadinessFacts & {
    readonly initiative: InitiativePlace;
    readonly assigned: boolean;
    readonly ownedCheckIds: readonly string[];
  })[];
  /** The open decisions the member owns. */
  readonly decisions: readonly {
    readonly id: string;
    readonly title: string;
    readonly dueDate: string | null;
    readonly initiative: InitiativePlace;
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
  /** An initiative's checkpoints and what each depends on, or null. */
  forMap(
    context: RecordContext,
    initiativeId: string,
  ): Promise<DeliveryMapFacts | null>;
  /** The open work of the context's own user, and nobody else's. */
  forMember(context: RecordContext): Promise<MemberWorkFacts>;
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

async function findInitiative(
  tx: Transaction,
  organizationId: string,
  initiativeId: string,
) {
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

  return initiative;
}

/** Where each of these checkpoints is, by id. */
async function placesOf(
  tx: Transaction,
  organizationId: string,
  checkpointIds: readonly string[],
) {
  const rows =
    checkpointIds.length === 0
      ? []
      : await tx
          .select({
            id: checkpoints.id,
            workstreamId: checkpoints.workstreamId,
            initiativeId: workstreams.initiativeId,
          })
          .from(checkpoints)
          .innerJoin(
            workstreams,
            and(
              eq(workstreams.organizationId, checkpoints.organizationId),
              eq(workstreams.id, checkpoints.workstreamId),
            ),
          )
          .where(
            and(
              eq(checkpoints.organizationId, organizationId),
              inArray(checkpoints.id, [...checkpointIds]),
            ),
          );

  return new Map(rows.map(({ id, ...place }) => [id, place]));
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
        const initiative = await findInitiative(
          tx,
          organizationId,
          initiativeId,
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
    forMap(context, initiativeId) {
      const { organizationId } = context;

      return withContext(db, context, async (tx) => {
        const initiative = await findInitiative(
          tx,
          organizationId,
          initiativeId,
        );

        if (!initiative) {
          return null;
        }

        const found = await loadCheckpoints(
          tx,
          organizationId,
          eq(workstreams.initiativeId, initiativeId),
        );
        const completed = await tx
          .select({
            id: checkpoints.id,
            completedAt: checkpoints.completedAt,
          })
          .from(checkpoints)
          .innerJoin(
            workstreams,
            and(
              eq(workstreams.organizationId, checkpoints.organizationId),
              eq(workstreams.id, checkpoints.workstreamId),
            ),
          )
          .where(
            and(
              eq(checkpoints.organizationId, organizationId),
              eq(workstreams.initiativeId, initiativeId),
            ),
          );
        const completedAt = new Map(
          completed.map((row) => [row.id, row.completedAt]),
        );
        const assignees = await assignmentsOf(
          tx,
          organizationId,
          found.map((checkpoint) => checkpoint.id),
        );
        const places = await placesOf(tx, organizationId, [
          ...new Set(
            found.flatMap((checkpoint) =>
              checkpoint.blockers.map((blocker) => blocker.id),
            ),
          ),
        ]);
        const names = await tx
          .select({ id: workstreams.id, name: workstreams.name })
          .from(workstreams)
          .where(
            and(
              eq(workstreams.organizationId, organizationId),
              eq(workstreams.initiativeId, initiativeId),
            ),
          )
          .orderBy(asc(workstreams.name), asc(workstreams.id));

        return {
          initiative,
          workstreams: names,
          checkpoints: found.map((checkpoint) => ({
            ...checkpoint,
            completedAt: completedAt.get(checkpoint.id) ?? null,
            assigneeUserIds: (assignees.get(checkpoint.id) ?? []).map(
              ({ userId }) => userId,
            ),
            // A checkpoint is never deleted, so every blocker has its place.
            blockers: checkpoint.blockers.map((blocker) => ({
              ...blocker,
              ...places.get(blocker.id)!,
            })),
          })),
        };
      });
    },

    forMember(context) {
      const { organizationId, userId } = context;

      return withContext(db, context, async (tx) => {
        const isTheirs = and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.userId, userId),
        );
        const assigned = await tx
          .select({ checkpointId: checkpointAssignees.checkpointId })
          .from(checkpointAssignees)
          .innerJoin(
            memberships,
            and(
              eq(
                memberships.organizationId,
                checkpointAssignees.organizationId,
              ),
              eq(memberships.id, checkpointAssignees.membershipId),
            ),
          )
          .where(
            and(
              eq(checkpointAssignees.organizationId, organizationId),
              isTheirs,
            ),
          );
        const owned = await tx
          .select({
            id: readinessChecks.id,
            checkpointId: readinessChecks.checkpointId,
          })
          .from(readinessChecks)
          .innerJoin(
            memberships,
            and(
              eq(memberships.organizationId, readinessChecks.organizationId),
              eq(memberships.id, readinessChecks.ownerMembershipId),
            ),
          )
          .where(
            and(
              eq(readinessChecks.organizationId, organizationId),
              ne(readinessChecks.outcome, 'passed'),
              isTheirs,
            ),
          );
        const assignedIds = new Set(assigned.map((row) => row.checkpointId));
        const ids = [
          ...new Set([...assignedIds, ...owned.map((row) => row.checkpointId)]),
        ];
        const initiativeColumns = {
          id: initiatives.id,
          name: initiatives.name,
          status: initiatives.status,
        };
        const found =
          ids.length === 0
            ? []
            : await loadCheckpoints(
                tx,
                organizationId,
                inArray(checkpoints.id, ids),
              );
        const places =
          found.length === 0
            ? []
            : await tx
                .select({
                  workstreamId: workstreams.id,
                  initiative: initiativeColumns,
                })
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
                    inArray(
                      workstreams.id,
                      found.map((checkpoint) => checkpoint.workstreamId),
                    ),
                  ),
                );
        const initiativeOf = new Map(
          places.map((place) => [place.workstreamId, place.initiative]),
        );
        const decisions = await tx
          .select({
            id: decisionRecords.id,
            title: decisionRecords.title,
            dueDate: decisionRecords.dueDate,
            initiative: initiativeColumns,
          })
          .from(decisionRecords)
          .innerJoin(
            memberships,
            and(
              eq(memberships.organizationId, decisionRecords.organizationId),
              eq(memberships.id, decisionRecords.ownerMembershipId),
            ),
          )
          .innerJoin(
            initiatives,
            and(
              eq(initiatives.organizationId, decisionRecords.organizationId),
              eq(initiatives.id, decisionRecords.initiativeId),
            ),
          )
          .where(
            and(
              eq(decisionRecords.organizationId, organizationId),
              eq(decisionRecords.state, 'open'),
              isTheirs,
            ),
          );

        return {
          decisions,
          checkpoints: found.map((checkpoint) => ({
            ...checkpoint,
            initiative: initiativeOf.get(checkpoint.workstreamId)!,
            assigned: assignedIds.has(checkpoint.id),
            ownedCheckIds: owned
              .filter((row) => row.checkpointId === checkpoint.id)
              .map((row) => row.id),
          })),
        };
      });
    },
  };
}
