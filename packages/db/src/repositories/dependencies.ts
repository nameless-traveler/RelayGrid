import { randomUUID } from 'node:crypto';

import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import { withOutbox, type EventContext } from '../outbox.js';
import {
  activityEvents,
  checkpoints,
  dependencyEdges,
  initiatives,
  workstreams,
  type CheckpointStatus,
} from '../schema.js';

import { findActiveMembershipId } from './active-membership.js';
import {
  findDependencyProblem,
  type DependencyEdge,
  type DependencyProblem,
} from './dependency-rules.js';

/** "`from` blocks `to`": `to` cannot be finished before `from` is. */
export interface Dependency {
  readonly id: string;
  readonly fromCheckpointId: string;
  readonly toCheckpointId: string;
  readonly createdAt: Date;
}

/** Who is acting and for which organization (the row-level security context). */
export type DependencyContext = EventContext;

export interface NewDependency {
  readonly fromCheckpointId: string;
  readonly toCheckpointId: string;
}

export type AddDependencyResult =
  | { readonly ok: true; readonly dependency: Dependency }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problems: readonly DependencyProblem[];
    }
  // One of the checkpoints does not exist in the organization (or is another's).
  | { readonly ok: false; readonly reason: 'not_found' }
  // The caller stopped being an active member after the request was checked.
  | { readonly ok: false; readonly reason: 'not_a_member' };

export type RemoveDependencyResult =
  | { readonly ok: true }
  // There is no such edge in the organization (or it is another's).
  | { readonly ok: false; readonly reason: 'not_found' }
  | { readonly ok: false; readonly reason: 'not_a_member' };

/** How an edge looks from one of its ends. */
export type DependencyDirection = 'blocked_by' | 'blocks';

/** An edge as seen from a checkpoint, with the checkpoint at the other end. */
export interface CheckpointDependency {
  readonly id: string;
  readonly direction: DependencyDirection;
  readonly createdAt: Date;
  readonly checkpoint: {
    readonly id: string;
    readonly title: string;
    readonly status: CheckpointStatus;
    readonly dueDate: string | null;
    readonly workstreamId: string;
    readonly workstreamName: string;
    readonly initiativeId: string;
    readonly initiativeName: string;
  };
}

/** Where to start and how many rows to read in a dependency listing. */
export interface DependencyPage {
  readonly limit: number;
  /** The `[direction, other title, edge id]` of the last edge already seen. */
  readonly after?:
    readonly [direction: DependencyDirection, title: string, id: string] | null;
}

export interface DependencyRepository {
  /**
   * Adds the edge "`from` blocks `to`" between two checkpoints of the
   * context's organization (they may belong to different workstreams and
   * initiatives). The id is generated here, never taken from the caller. The
   * organization's dependency lock is taken first and held to the end of the
   * transaction, so two edges added at the same moment are checked one after
   * the other, each against the graph the other left; without it, A blocks B
   * and B blocks A could both pass the check and both commit. Then the edge is
   * refused as a `self_dependency`, a `duplicate_dependency`, or an edge that
   * `would_create_cycle` (see `findDependencyProblem`). Otherwise the edge, its
   * `dependency.added` activity row (as the caller's own membership) and its
   * outbox event commit together. The caller must already have been checked as
   * an active member with a role that may write (the route's guards).
   */
  add(
    context: DependencyContext,
    input: NewDependency,
  ): Promise<AddDependencyResult>;
  /**
   * Deletes an edge of the context's organization (ADR 0006), with its
   * `dependency.removed` activity row and outbox event in the same
   * transaction. Of two removals at the same moment, one deletes the row and
   * records the events; the other finds nothing.
   */
  remove(
    context: DependencyContext,
    id: string,
  ): Promise<RemoveDependencyResult>;
  /**
   * The edges that touch one checkpoint: what blocks it, then what it blocks,
   * each by the other checkpoint's title and then the edge id, which is a
   * total order. Returns at most `limit` rows after the key when `after` is
   * given, or null when the context's organization has no such checkpoint.
   */
  list(
    context: DependencyContext,
    checkpointId: string,
    page: DependencyPage,
  ): Promise<readonly CheckpointDependency[] | null>;
}

/**
 * Takes the lock that serializes changes to the dependency graph of one
 * organization, until the transaction ends. It is a transaction-level advisory
 * lock, not a row lock, because the runtime role cannot lock edge rows (it has
 * no UPDATE on them) and a new edge has no row to lock yet. Organizations do
 * not wait for each other.
 */
export async function lockDependencyGraph(
  tx: Transaction,
  organizationId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`dependency_edges:${organizationId}`}::text, 0))`,
  );
}

/**
 * The edges `findDependencyProblem` needs for a new edge: every edge reachable
 * from `to` (what it blocks, what that blocks, and so on), and the edge itself
 * if it already exists. A walk that stops at nodes it has seen cannot loop,
 * even on data that already has a cycle.
 */
async function edgesAround(
  tx: Transaction,
  organizationId: string,
  proposed: NewDependency,
): Promise<DependencyEdge[]> {
  const { fromCheckpointId, toCheckpointId } = proposed;
  const result = await tx.execute<{ from: string; to: string }>(sql`
    with recursive blocked(id) as (
      select ${toCheckpointId}::uuid
      union
      select edge.to_checkpoint_id
        from dependency_edges edge
        join blocked on edge.from_checkpoint_id = blocked.id
       where edge.organization_id = ${organizationId}::uuid
    )
    select edge.from_checkpoint_id as "from", edge.to_checkpoint_id as "to"
      from dependency_edges edge
     where edge.organization_id = ${organizationId}::uuid
       and (edge.from_checkpoint_id in (select id from blocked)
         or (edge.from_checkpoint_id = ${fromCheckpointId}::uuid
         and edge.to_checkpoint_id = ${toCheckpointId}::uuid))
  `);

  return result.rows;
}

/** The titles of the named checkpoints of the organization, by id. */
async function titlesOf(
  tx: Transaction,
  organizationId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const found = await tx
    .select({ id: checkpoints.id, title: checkpoints.title })
    .from(checkpoints)
    .where(
      and(
        eq(checkpoints.organizationId, organizationId),
        inArray(checkpoints.id, ids),
      ),
    );

  return new Map(found.map((row) => [row.id, row.title]));
}

/**
 * Dependency data access. Every query runs through `withOutbox`, so row-level
 * security applies as the restricted runtime role (ADR 0004). The rules the
 * database cannot see live here and in `dependency-rules.ts`: an edge must not
 * close a cycle, and the check and the insert must not interleave with another
 * edge's. Both ends must be in the context's organization: the lookup of the
 * two checkpoints is scoped to it, and the composite foreign keys check it
 * again.
 */
export function createDependencyRepository(db: Database): DependencyRepository {
  return {
    add(context, input) {
      const id = randomUUID();
      const { organizationId } = context;
      // The database answers ids in lower case; compare like with like.
      const fromCheckpointId = input.fromCheckpointId.toLowerCase();
      const toCheckpointId = input.toCheckpointId.toLowerCase();

      return withOutbox<AddDependencyResult>(
        db,
        context,
        async (tx, events) => {
          const actorMembershipId = await findActiveMembershipId(
            tx,
            organizationId,
            context.userId,
          );

          if (!actorMembershipId) {
            return { ok: false, reason: 'not_a_member' };
          }

          const titles = await titlesOf(tx, organizationId, [
            fromCheckpointId,
            toCheckpointId,
          ]);

          if (!titles.has(fromCheckpointId) || !titles.has(toCheckpointId)) {
            return { ok: false, reason: 'not_found' };
          }

          // The lock comes before the read: the read must see every edge that
          // was committed by a transaction that held the lock before this one.
          await lockDependencyGraph(tx, organizationId);

          const problem = findDependencyProblem(
            await edgesAround(tx, organizationId, {
              fromCheckpointId,
              toCheckpointId,
            }),
            { from: fromCheckpointId, to: toCheckpointId },
          );

          if (problem) {
            return { ok: false, reason: 'invalid', problems: [problem] };
          }

          const [row] = await tx
            .insert(dependencyEdges)
            .values({ id, organizationId, fromCheckpointId, toCheckpointId })
            .returning({ createdAt: dependencyEdges.createdAt });

          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId,
            subjectType: 'dependency',
            subjectId: id,
            type: 'dependency.added',
            payload: {
              fromCheckpointId,
              toCheckpointId,
              fromTitle: titles.get(fromCheckpointId),
              toTitle: titles.get(toCheckpointId),
            },
          });
          events.record({
            type: 'dependency.added',
            payload: { dependencyId: id, fromCheckpointId, toCheckpointId },
          });

          return {
            ok: true,
            dependency: {
              id,
              fromCheckpointId,
              toCheckpointId,
              createdAt: row!.createdAt,
            },
          };
        },
      );
    },

    remove(context, id) {
      const { organizationId } = context;

      // No dependency lock: removing an edge cannot close a cycle.
      return withOutbox<RemoveDependencyResult>(
        db,
        context,
        async (tx, events) => {
          const actorMembershipId = await findActiveMembershipId(
            tx,
            organizationId,
            context.userId,
          );

          if (!actorMembershipId) {
            return { ok: false, reason: 'not_a_member' };
          }

          const [edge] = await tx
            .delete(dependencyEdges)
            .where(
              and(
                eq(dependencyEdges.organizationId, organizationId),
                eq(dependencyEdges.id, id),
              ),
            )
            .returning();

          if (!edge) {
            return { ok: false, reason: 'not_found' };
          }

          const { fromCheckpointId, toCheckpointId } = edge;
          const titles = await titlesOf(tx, organizationId, [
            fromCheckpointId,
            toCheckpointId,
          ]);

          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId,
            subjectType: 'dependency',
            subjectId: edge.id,
            type: 'dependency.removed',
            payload: {
              fromCheckpointId,
              toCheckpointId,
              fromTitle: titles.get(fromCheckpointId),
              toTitle: titles.get(toCheckpointId),
            },
          });
          events.record({
            type: 'dependency.removed',
            payload: {
              dependencyId: edge.id,
              fromCheckpointId,
              toCheckpointId,
            },
          });

          return { ok: true };
        },
      );
    },

    list(context, checkpointId, { limit, after }) {
      const { organizationId } = context;
      const self = checkpointId.toLowerCase();

      return withContext(db, context, async (tx) => {
        if (!(await titlesOf(tx, organizationId, [self])).has(self)) {
          return null;
        }

        const direction = sql<DependencyDirection>`case when ${dependencyEdges.toCheckpointId} = ${self}::uuid then 'blocked_by' else 'blocks' end`;
        const otherId = sql`case when ${dependencyEdges.toCheckpointId} = ${self}::uuid then ${dependencyEdges.fromCheckpointId} else ${dependencyEdges.toCheckpointId} end`;
        const rows = await tx
          .select({
            id: dependencyEdges.id,
            direction,
            createdAt: dependencyEdges.createdAt,
            checkpoint: {
              id: checkpoints.id,
              title: checkpoints.title,
              status: checkpoints.status,
              dueDate: checkpoints.dueDate,
              workstreamId: checkpoints.workstreamId,
              workstreamName: workstreams.name,
              initiativeId: workstreams.initiativeId,
              initiativeName: initiatives.name,
            },
          })
          .from(dependencyEdges)
          .innerJoin(
            checkpoints,
            and(
              eq(checkpoints.organizationId, dependencyEdges.organizationId),
              eq(checkpoints.id, otherId),
            ),
          )
          .innerJoin(
            workstreams,
            and(
              eq(workstreams.organizationId, checkpoints.organizationId),
              eq(workstreams.id, checkpoints.workstreamId),
            ),
          )
          .innerJoin(
            initiatives,
            and(
              eq(initiatives.organizationId, workstreams.organizationId),
              eq(initiatives.id, workstreams.initiativeId),
            ),
          )
          .where(
            and(
              eq(dependencyEdges.organizationId, organizationId),
              or(
                eq(dependencyEdges.fromCheckpointId, self),
                eq(dependencyEdges.toCheckpointId, self),
              ),
              after
                ? sql`(${direction}, ${checkpoints.title}, ${dependencyEdges.id}) > (${after[0]}, ${after[1]}, ${after[2]}::uuid)`
                : undefined,
            ),
          )
          .orderBy(
            asc(direction),
            asc(checkpoints.title),
            asc(dependencyEdges.id),
          )
          .limit(limit);

        return rows;
      });
    },
  };
}
