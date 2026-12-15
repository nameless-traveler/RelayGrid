import { randomUUID } from 'node:crypto';

import { and, asc, eq, gt, isNull, or } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import { withOutbox, type EventContext } from '../outbox.js';
import {
  activityEvents,
  initiatives,
  memberships,
  type InitiativeStatus,
} from '../schema.js';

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

/** The id of the user's active membership in the organization, if any. */
async function findActiveMembershipId(
  tx: Transaction,
  organizationId: string,
  userId: string,
): Promise<string | null> {
  const [found] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        isNull(memberships.removedAt),
      ),
    )
    .limit(1);

  return found?.id ?? null;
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
