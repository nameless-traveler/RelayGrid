import { randomUUID } from 'node:crypto';

import { and, asc, eq, gt, or, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import { withOutbox, type EventContext } from '../outbox.js';
import {
  activityEvents,
  initiatives,
  memberships,
  type InitiativeStatus,
} from '../schema.js';
import { changedElsewhere, oneSpelling } from './concurrent-edit.js';

import { findActiveMembershipId, lockMembership } from './active-membership.js';
import { lockRow } from './row-lock.js';
import {
  finishedInitiativeStatuses,
  releaseFormerWorkstreamOwners,
} from './unfinished-work.js';

/** An initiative as seen by a member of its organization. */
export interface Initiative {
  readonly id: string;
  readonly name: string;
  readonly status: InitiativeStatus;
  /** `YYYY-MM-DD`. */
  readonly startDate: string | null;
  readonly dueDate: string | null;
  /** The user behind the owner's membership, or null when nobody owns it. */
  readonly ownerUserId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Who is acting and for which organization (the row-level security context). */
export type InitiativeContext = EventContext;

export interface NewInitiative {
  readonly name: string;
  readonly status?: InitiativeStatus | undefined;
  readonly startDate?: string | null | undefined;
  readonly dueDate?: string | null | undefined;
  readonly ownerUserId?: string | null | undefined;
}

/** What an update may change. A field left out stays; null clears a date or the owner. */
export interface InitiativeChanges {
  readonly name?: string | undefined;
  readonly status?: InitiativeStatus | undefined;
  readonly startDate?: string | null | undefined;
  readonly dueDate?: string | null | undefined;
  readonly ownerUserId?: string | null | undefined;
  /** What each value was when the caller read it (see `concurrent-edit.ts`). */
  readonly expected?: Omit<InitiativeChanges, 'expected'> | undefined;
}

/** Something wrong with the values, which a form shows next to the input. */
export type InitiativeProblem =
  'owner_not_active_member' | 'dates_out_of_order';

export type CreateInitiativeResult =
  | { readonly ok: true; readonly initiative: Initiative }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problems: readonly InitiativeProblem[];
    }
  // The caller stopped being an active member after the request was checked.
  | { readonly ok: false; readonly reason: 'not_a_member' };

export type UpdateInitiativeResult =
  | { readonly ok: true; readonly initiative: Initiative }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problems: readonly InitiativeProblem[];
    }
  // Someone else changed these since the caller read them; nothing is written.
  | {
      readonly ok: false;
      readonly reason: 'changed_elsewhere';
      readonly fields: readonly string[];
    }
  | { readonly ok: false; readonly reason: 'not_found' }
  | { readonly ok: false; readonly reason: 'not_a_member' };

/** Where to start and how many rows to read in an initiative listing. */
export interface InitiativePage {
  readonly limit: number;
  /** The `[name, id]` of the last initiative already seen. */
  readonly after?: readonly [name: string, id: string] | null;
}

export interface InitiativeRepository {
  /**
   * Creates an initiative in the context's organization. The id is generated
   * here, never taken from the caller. The initiative, its `activity_events`
   * row (as the caller's own membership) and its outbox event commit together.
   * The caller must already have been checked as an active member with a role
   * that may write (the route's guards).
   */
  create(
    context: InitiativeContext,
    input: NewInitiative,
  ): Promise<CreateInitiativeResult>;
  /** One initiative of the context's organization, or null if there is none (or it is another organization's). */
  find(context: InitiativeContext, id: string): Promise<Initiative | null>;
  /**
   * Changes an initiative of the context's organization. The row is locked
   * first, so two edits run one after the other and each activity event's old
   * values are the ones that edit replaced. Dates and owner are checked on the
   * values the initiative would have afterwards, so sending only `dueDate`
   * is compared with the stored start date. When no value would change,
   * nothing is written and no event is recorded. Otherwise the initiative,
   * its `initiative.updated` activity row (`{ changes: { field: { from, to } } }`)
   * and its outbox event commit together. A named owner must be an active
   * member; an owner who is not being changed is not checked again.
   */
  update(
    context: InitiativeContext,
    id: string,
    changes: InitiativeChanges,
  ): Promise<UpdateInitiativeResult>;
  /**
   * Lists the organization's initiatives ordered by name, then id, which is a
   * total order. Returns at most `limit` rows after the key `[name, id]` when
   * `after` is given.
   */
  list(
    context: InitiativeContext,
    page: InitiativePage,
  ): Promise<readonly Initiative[]>;
}

/** Dates are `YYYY-MM-DD`, so comparing them as text is comparing them in time. */
export function datesOrdered(
  startDate: string | null,
  dueDate: string | null,
): boolean {
  return startDate === null || dueDate === null || startDate <= dueDate;
}

/** An initiative with its owner's user id, from the owner's membership. */
function selectInitiatives(tx: Transaction) {
  return tx
    .select({
      id: initiatives.id,
      name: initiatives.name,
      status: initiatives.status,
      startDate: initiatives.startDate,
      dueDate: initiatives.dueDate,
      ownerUserId: memberships.userId,
      createdAt: initiatives.createdAt,
      updatedAt: initiatives.updatedAt,
    })
    .from(initiatives)
    .leftJoin(
      memberships,
      and(
        eq(memberships.organizationId, initiatives.organizationId),
        eq(memberships.id, initiatives.ownerMembershipId),
      ),
    );
}

/**
 * Initiative data access. Every query runs through `withContext` or
 * `withOutbox`, so row-level security applies as the restricted runtime role
 * (ADR 0004). The domain rules the database cannot see live here: a named
 * owner must be an _active_ member, and the caller is recorded as the actor.
 */
export function createInitiativeRepository(db: Database): InitiativeRepository {
  return {
    async create(context, input) {
      const id = randomUUID();
      const { organizationId } = context;

      return withOutbox<CreateInitiativeResult>(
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

          const ownerUserId = input.ownerUserId ?? null;
          const ownerMembershipId = ownerUserId
            ? await findActiveMembershipId(tx, organizationId, ownerUserId)
            : null;
          const startDate = input.startDate ?? null;
          const dueDate = input.dueDate ?? null;
          const problems: InitiativeProblem[] = [];

          if (ownerUserId && !ownerMembershipId) {
            problems.push('owner_not_active_member');
          }

          if (!datesOrdered(startDate, dueDate)) {
            problems.push('dates_out_of_order');
          }

          if (problems.length > 0) {
            return { ok: false, reason: 'invalid', problems };
          }

          const [row] = await tx
            .insert(initiatives)
            .values({
              id,
              organizationId,
              name: input.name,
              ...(input.status ? { status: input.status } : {}),
              startDate,
              dueDate,
              ownerMembershipId,
            })
            .returning();
          const initiative: Initiative = {
            id,
            name: row!.name,
            status: row!.status,
            startDate: row!.startDate,
            dueDate: row!.dueDate,
            ownerUserId,
            createdAt: row!.createdAt,
            updatedAt: row!.updatedAt,
          };

          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId,
            subjectType: 'initiative',
            subjectId: id,
            type: 'initiative.created',
            payload: {
              name: initiative.name,
              status: initiative.status,
              startDate,
              dueDate,
              ownerUserId,
            },
          });
          events.record({
            type: 'initiative.created',
            payload: { initiativeId: id },
          });

          return { ok: true, initiative };
        },
      );
    },

    async find(context, id) {
      const [found] = await withContext(db, context, (tx) =>
        selectInitiatives(tx)
          .where(
            and(
              eq(initiatives.organizationId, context.organizationId),
              eq(initiatives.id, id),
            ),
          )
          .limit(1),
      );

      return found ?? null;
    },

    update(context, id, changes) {
      const { organizationId } = context;

      return withOutbox<UpdateInitiativeResult>(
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
            eq(initiatives.organizationId, organizationId),
            eq(initiatives.id, id),
          )!;
          await lockRow(tx, initiatives, one);
          const [current] = await selectInitiatives(tx).where(one);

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
            ['name', 'status', 'startDate', 'dueDate', 'ownerUserId'],
          );

          if (clashes.length > 0) {
            return { ok: false, reason: 'changed_elsewhere', fields: clashes };
          }

          const next = {
            name: changes.name ?? current.name,
            status: changes.status ?? current.status,
            startDate:
              changes.startDate !== undefined
                ? changes.startDate
                : current.startDate,
            dueDate:
              changes.dueDate !== undefined ? changes.dueDate : current.dueDate,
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
            return { ok: true, initiative: current };
          }

          const reopened =
            finishedInitiativeStatuses.includes(current.status) &&
            !finishedInitiativeStatuses.includes(next.status);

          // An owner who left keeps a finished initiative, not an open one.
          if (
            reopened &&
            !changed.ownerUserId &&
            current.ownerUserId &&
            !(await findActiveMembershipId(
              tx,
              organizationId,
              current.ownerUserId,
            ))
          ) {
            next.ownerUserId = null;
            changed.ownerUserId = { from: current.ownerUserId, to: null };
          }

          const problems: InitiativeProblem[] = [];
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
              problems.push('owner_not_active_member');
            }
          }

          if (!datesOrdered(next.startDate, next.dueDate)) {
            problems.push('dates_out_of_order');
          }

          if (problems.length > 0) {
            return { ok: false, reason: 'invalid', problems };
          }

          const [row] = await tx
            .update(initiatives)
            .set({
              ...(changed.name ? { name: next.name } : {}),
              ...(changed.status ? { status: next.status } : {}),
              ...(changed.startDate ? { startDate: next.startDate } : {}),
              ...(changed.dueDate ? { dueDate: next.dueDate } : {}),
              ...(ownerMembershipId !== undefined ? { ownerMembershipId } : {}),
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(initiatives.organizationId, organizationId),
                eq(initiatives.id, id),
              ),
            )
            .returning({ updatedAt: initiatives.updatedAt });

          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId,
            subjectType: 'initiative',
            subjectId: id,
            type: 'initiative.updated',
            payload: { changes: changed },
          });

          if (reopened) {
            await releaseFormerWorkstreamOwners(
              tx,
              organizationId,
              actorMembershipId,
              id,
            );
          }
          events.record({
            type: 'initiative.updated',
            payload: {
              initiativeId: id,
              changedFields: Object.keys(changed),
            },
          });

          return {
            ok: true,
            initiative: { ...current, ...next, updatedAt: row!.updatedAt },
          };
        },
      );
    },

    list(context, { limit, after }) {
      return withContext(db, context, (tx) =>
        selectInitiatives(tx)
          .where(
            and(
              eq(initiatives.organizationId, context.organizationId),
              after
                ? or(
                    gt(initiatives.name, after[0]),
                    and(
                      eq(initiatives.name, after[0]),
                      gt(initiatives.id, after[1]),
                    ),
                  )
                : undefined,
            ),
          )
          .orderBy(asc(initiatives.name), asc(initiatives.id))
          .limit(limit),
      );
    },
  };
}
