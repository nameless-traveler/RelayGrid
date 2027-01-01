import { randomUUID } from 'node:crypto';

import { and, asc, eq, gt, or, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import { withOutbox, type EventContext } from '../outbox.js';
import {
  activityEvents,
  initiatives,
  memberships,
  workstreams,
} from '../schema.js';
import { changedElsewhere, oneSpelling } from './concurrent-edit.js';

import { findActiveMembershipId, lockMembership } from './active-membership.js';
import { lockRow } from './row-lock.js';

/** A workstream as seen by a member of its organization. */
export interface Workstream {
  readonly id: string;
  readonly initiativeId: string;
  readonly name: string;
  /** The user behind the owner's membership, or null when nobody owns it. */
  readonly ownerUserId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Who is acting and for which organization (the row-level security context). */
export type WorkstreamContext = EventContext;

export interface NewWorkstream {
  readonly name: string;
  readonly ownerUserId?: string | null | undefined;
}

/** Something wrong with the values, which a form shows next to the input. */
export type WorkstreamProblem = 'owner_not_active_member';

export type CreateWorkstreamResult =
  | { readonly ok: true; readonly workstream: Workstream }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problems: readonly WorkstreamProblem[];
    }
  // There is no such initiative in the organization (or it is another's).
  | { readonly ok: false; readonly reason: 'not_found' }
  // The caller stopped being an active member after the request was checked.
  | { readonly ok: false; readonly reason: 'not_a_member' };

/** What an update may change. A field left out stays; null clears the owner. */
export interface WorkstreamChanges {
  readonly name?: string | undefined;
  readonly ownerUserId?: string | null | undefined;
  /** What each value was when the caller read it (see `concurrent-edit.ts`). */
  readonly expected?: Omit<WorkstreamChanges, 'expected'> | undefined;
}

export type UpdateWorkstreamResult =
  | { readonly ok: true; readonly workstream: Workstream }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problems: readonly WorkstreamProblem[];
    }
  // Someone else changed these since the caller read them; nothing is written.
  | {
      readonly ok: false;
      readonly reason: 'changed_elsewhere';
      readonly fields: readonly string[];
    }
  // There is no such workstream in that initiative of the organization.
  | { readonly ok: false; readonly reason: 'not_found' }
  // The caller stopped being an active member after the request was checked.
  | { readonly ok: false; readonly reason: 'not_a_member' };

/** Where to start and how many rows to read in a workstream listing. */
export interface WorkstreamPage {
  readonly limit: number;
  /** The `[name, id]` of the last workstream already seen. */
  readonly after?: readonly [name: string, id: string] | null;
}

export interface WorkstreamRepository {
  /**
   * Creates a workstream inside an initiative of the context's organization.
   * The id is generated here, never taken from the caller. The workstream, its
   * `activity_events` row (as the caller's own membership) and its outbox
   * event commit together. The caller must already have been checked as an
   * active member with a role that may write (the route's guards).
   */
  create(
    context: WorkstreamContext,
    initiativeId: string,
    input: NewWorkstream,
  ): Promise<CreateWorkstreamResult>;
  /**
   * One workstream of an initiative of the context's organization, or null if
   * there is none: no such id, another organization's, or one that belongs to
   * a different initiative than the one asked for.
   */
  find(
    context: WorkstreamContext,
    initiativeId: string,
    id: string,
  ): Promise<Workstream | null>;
  /**
   * Changes a workstream. The row is locked first, so two edits run one after
   * the other and each activity event's old values are the ones that edit
   * replaced. When no value would change, nothing is written and no event is
   * recorded. Otherwise the workstream, its `workstream.updated` activity row
   * (`{ changes: { field: { from, to } } }`) and its outbox event commit
   * together. A named owner must be an active member; an owner who is not
   * being changed is not checked again. A workstream never moves to another
   * initiative.
   */
  update(
    context: WorkstreamContext,
    initiativeId: string,
    id: string,
    changes: WorkstreamChanges,
  ): Promise<UpdateWorkstreamResult>;
  /**
   * Lists the workstreams of one initiative ordered by name, then id, which is
   * a total order. Returns at most `limit` rows after the key `[name, id]`
   * when `after` is given, or null when the context's organization has no
   * such initiative.
   */
  list(
    context: WorkstreamContext,
    initiativeId: string,
    page: WorkstreamPage,
  ): Promise<readonly Workstream[] | null>;
}

/** Whether the organization has an initiative with this id. */
async function initiativeExists(
  tx: Transaction,
  organizationId: string,
  initiativeId: string,
): Promise<boolean> {
  const [found] = await tx
    .select({ id: initiatives.id })
    .from(initiatives)
    .where(
      and(
        eq(initiatives.organizationId, organizationId),
        eq(initiatives.id, initiativeId),
      ),
    )
    .limit(1);

  return found !== undefined;
}

/** A workstream with its owner's user id, from the owner's membership. */
function selectWorkstreams(tx: Transaction) {
  return tx
    .select({
      id: workstreams.id,
      initiativeId: workstreams.initiativeId,
      name: workstreams.name,
      ownerUserId: memberships.userId,
      createdAt: workstreams.createdAt,
      updatedAt: workstreams.updatedAt,
    })
    .from(workstreams)
    .leftJoin(
      memberships,
      and(
        eq(memberships.organizationId, workstreams.organizationId),
        eq(memberships.id, workstreams.ownerMembershipId),
      ),
    );
}

/**
 * Workstream data access. Every query runs through `withContext` or
 * `withOutbox`, so row-level security applies as the restricted runtime role
 * (ADR 0004). The domain rules the database cannot see live here: a named
 * owner must be an _active_ member, and the caller is recorded as the actor.
 */
export function createWorkstreamRepository(db: Database): WorkstreamRepository {
  return {
    async create(context, initiativeId, input) {
      const id = randomUUID();
      const { organizationId } = context;

      return withOutbox<CreateWorkstreamResult>(
        db,
        context,
        async (tx, events) => {
          await lockMembership(tx, organizationId, 'shared');
          const actorMembershipId = await findActiveMembershipId(
            tx,
            organizationId,
            context.userId,
          );

          if (!actorMembershipId) {
            return { ok: false, reason: 'not_a_member' };
          }

          if (!(await initiativeExists(tx, organizationId, initiativeId))) {
            return { ok: false, reason: 'not_found' };
          }

          const ownerUserId = input.ownerUserId ?? null;
          const ownerMembershipId = ownerUserId
            ? await findActiveMembershipId(tx, organizationId, ownerUserId)
            : null;

          if (ownerUserId && !ownerMembershipId) {
            return {
              ok: false,
              reason: 'invalid',
              problems: ['owner_not_active_member'],
            };
          }

          const [row] = await tx
            .insert(workstreams)
            .values({
              id,
              organizationId,
              initiativeId,
              name: input.name,
              ownerMembershipId,
            })
            .returning();
          const workstream: Workstream = {
            id,
            initiativeId,
            name: row!.name,
            ownerUserId,
            createdAt: row!.createdAt,
            updatedAt: row!.updatedAt,
          };

          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId,
            subjectType: 'workstream',
            subjectId: id,
            type: 'workstream.created',
            payload: { name: workstream.name, initiativeId, ownerUserId },
          });
          events.record({
            type: 'workstream.created',
            payload: { workstreamId: id, initiativeId },
          });

          return { ok: true, workstream };
        },
      );
    },

    async find(context, initiativeId, id) {
      const [found] = await withContext(db, context, (tx) =>
        selectWorkstreams(tx)
          .where(
            and(
              eq(workstreams.organizationId, context.organizationId),
              eq(workstreams.initiativeId, initiativeId),
              eq(workstreams.id, id),
            ),
          )
          .limit(1),
      );

      return found ?? null;
    },

    update(context, initiativeId, id, changes) {
      const { organizationId } = context;

      return withOutbox<UpdateWorkstreamResult>(
        db,
        context,
        async (tx, events) => {
          await lockMembership(tx, organizationId, 'shared');
          const actorMembershipId = await findActiveMembershipId(
            tx,
            organizationId,
            context.userId,
          );

          if (!actorMembershipId) {
            return { ok: false, reason: 'not_a_member' };
          }

          const one = and(
            eq(workstreams.organizationId, organizationId),
            eq(workstreams.initiativeId, initiativeId),
            eq(workstreams.id, id),
          )!;
          await lockRow(tx, workstreams, one);
          const [current] = await selectWorkstreams(tx).where(one);

          if (!current) {
            return { ok: false, reason: 'not_found' };
          }

          const clashes = changedElsewhere(
            current,
            { ...changes, ownerUserId: oneSpelling(changes.ownerUserId) },
            changes.expected && {
              ...changes.expected,
              ownerUserId: oneSpelling(changes.expected.ownerUserId),
            },
            ['name', 'ownerUserId'],
          );

          if (clashes.length > 0) {
            return { ok: false, reason: 'changed_elsewhere', fields: clashes };
          }

          const next = {
            name: changes.name ?? current.name,
            ownerUserId:
              changes.ownerUserId !== undefined
                ? changes.ownerUserId
                : current.ownerUserId,
          };
          const changed: Partial<
            Record<keyof typeof next, { from: unknown; to: unknown }>
          > = {};

          for (const field of Object.keys(next) as (keyof typeof next)[]) {
            if (next[field] !== current[field]) {
              changed[field] = { from: current[field], to: next[field] };
            }
          }

          if (Object.keys(changed).length === 0) {
            return { ok: true, workstream: current };
          }

          let ownerMembershipId: string | null | undefined;

          if (changed.ownerUserId) {
            ownerMembershipId = next.ownerUserId
              ? await findActiveMembershipId(
                  tx,
                  organizationId,
                  next.ownerUserId,
                )
              : null;

            if (next.ownerUserId && !ownerMembershipId) {
              return {
                ok: false,
                reason: 'invalid',
                problems: ['owner_not_active_member'],
              };
            }
          }

          const [row] = await tx
            .update(workstreams)
            .set({
              ...(changed.name ? { name: next.name } : {}),
              ...(ownerMembershipId !== undefined ? { ownerMembershipId } : {}),
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(workstreams.organizationId, organizationId),
                eq(workstreams.id, id),
              ),
            )
            .returning({ updatedAt: workstreams.updatedAt });

          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId,
            subjectType: 'workstream',
            subjectId: id,
            type: 'workstream.updated',
            payload: { changes: changed },
          });
          events.record({
            type: 'workstream.updated',
            payload: {
              workstreamId: id,
              initiativeId,
              changedFields: Object.keys(changed),
            },
          });

          return {
            ok: true,
            workstream: { ...current, ...next, updatedAt: row!.updatedAt },
          };
        },
      );
    },

    list(context, initiativeId, { limit, after }) {
      const { organizationId } = context;

      return withContext(db, context, async (tx) => {
        if (!(await initiativeExists(tx, organizationId, initiativeId))) {
          return null;
        }

        return selectWorkstreams(tx)
          .where(
            and(
              eq(workstreams.organizationId, organizationId),
              eq(workstreams.initiativeId, initiativeId),
              after
                ? or(
                    gt(workstreams.name, after[0]),
                    and(
                      eq(workstreams.name, after[0]),
                      gt(workstreams.id, after[1]),
                    ),
                  )
                : undefined,
            ),
          )
          .orderBy(asc(workstreams.name), asc(workstreams.id))
          .limit(limit);
      });
    },
  };
}
