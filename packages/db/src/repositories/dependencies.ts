import { randomUUID } from 'node:crypto';

import { and, eq, inArray, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import type { Transaction } from '../context.js';
import { withOutbox, type EventContext } from '../outbox.js';
import { activityEvents, checkpoints, dependencyEdges } from '../schema.js';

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
      const { fromCheckpointId, toCheckpointId } = input;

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

          const found = await tx
            .select({ id: checkpoints.id, title: checkpoints.title })
            .from(checkpoints)
            .where(
              and(
                eq(checkpoints.organizationId, organizationId),
                inArray(checkpoints.id, [fromCheckpointId, toCheckpointId]),
              ),
            );
          const titles = new Map(found.map((row) => [row.id, row.title]));

          if (!titles.has(fromCheckpointId) || !titles.has(toCheckpointId)) {
            return { ok: false, reason: 'not_found' };
          }

          // The lock comes before the read: the read must see every edge that
          // was committed by a transaction that held the lock before this one.
          await lockDependencyGraph(tx, organizationId);

          const problem = findDependencyProblem(
            await edgesAround(tx, organizationId, input),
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
  };
}
