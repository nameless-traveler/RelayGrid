import { and, count, eq, isNull, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import { withOutbox, type EventContext } from '../outbox.js';
import {
  activityEvents,
  invitations,
  memberships,
  users,
  type MembershipRole,
} from '../schema.js';

import { lockMembership } from './active-membership.js';
import { withdrawInvitationsSentBy } from './invitations.js';
import {
  assignableRoles,
  invitableRoles,
  mayRemove,
} from './membership-rules.js';
import type { OrganizationMember } from './organizations.js';
import {
  unassignUnfinishedWork,
  unfinishedWorkOf,
  type UnfinishedWork,
} from './unfinished-work.js';

/** A member, with what the caller may do about them. */
export interface MemberDetails {
  readonly member: OrganizationMember;
  /** The roles the caller may give them; none when the caller may not. */
  readonly assignableRoles: readonly MembershipRole[];
  /** Whether the caller may remove them; for oneself, leaving. */
  readonly removable: boolean;
  /** What removing them would unassign, and the invitations it would end. */
  readonly unfinishedWork: UnfinishedWork & { readonly invitations: number };
}

/**
 * `not_found`: no active member has that id here. `last_owner`: the
 * organization would be left without an owner.
 */
export type MemberRefusal =
  'not_a_member' | 'not_found' | 'role_not_allowed' | 'last_owner';

export interface MemberRepository {
  /** Owners and operators may ask about anyone, others only about themselves. */
  find(
    context: EventContext,
    userId: string,
  ): Promise<
    | { readonly ok: true; readonly details: MemberDetails }
    | {
        readonly ok: false;
        readonly reason: Exclude<MemberRefusal, 'last_owner'>;
      }
  >;
  /**
   * Changes a member's role, and withdraws the invitations they sent and may
   * no longer send. The same role again changes nothing.
   */
  changeRole(
    context: EventContext,
    userId: string,
    role: MembershipRole,
  ): Promise<
    | { readonly ok: true; readonly member: OrganizationMember }
    | { readonly ok: false; readonly reason: MemberRefusal }
  >;
  /**
   * Ends a membership, or leaves when `userId` is the caller's own: takes them
   * off their unfinished work and withdraws the invitations they sent, with
   * history, in one transaction.
   */
  remove(
    context: EventContext,
    userId: string,
  ): Promise<'removed' | MemberRefusal>;
}

/** The active membership of a user, with who they are. */
async function memberOf(
  tx: Transaction,
  organizationId: string,
  userId: string,
) {
  const [found] = await tx
    .select({
      membershipId: memberships.id,
      userId: memberships.userId,
      name: users.name,
      email: users.email,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        isNull(memberships.removedAt),
      ),
    );

  return found;
}

/**
 * The caller and the member they ask about. A caller who manages nobody learns
 * nothing about anyone but themselves, not even whether they are a member.
 */
async function parties(tx: Transaction, context: EventContext, userId: string) {
  const actor = await memberOf(tx, context.organizationId, context.userId);

  if (!actor) return { ok: false, reason: 'not_a_member' } as const;

  const self = actor.userId === userId.toLowerCase();

  if (!self && invitableRoles(actor.role).length === 0) {
    return { ok: false, reason: 'role_not_allowed' } as const;
  }

  const target = self
    ? actor
    : await memberOf(tx, context.organizationId, userId);

  return target
    ? ({ ok: true, actor, target, self } as const)
    : ({ ok: false, reason: 'not_found' } as const);
}

/** Read under the lock, so two owners cannot both be the one that stays. */
async function isLastOwner(
  tx: Transaction,
  organizationId: string,
  role: MembershipRole,
): Promise<boolean> {
  if (role !== 'owner') return false;

  const [owners] = await tx
    .select({ count: count() })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.role, 'owner'),
        isNull(memberships.removedAt),
      ),
    );

  return owners!.count <= 1;
}

const publicMember = ({
  userId,
  name,
  email,
  role,
}: OrganizationMember): OrganizationMember => ({ userId, name, email, role });

export function createMemberRepository(db: Database): MemberRepository {
  return {
    find(context, userId) {
      const { organizationId } = context;

      return withContext(db, context, async (tx) => {
        const found = await parties(tx, context, userId);

        if (!found.ok) return found;

        const { actor, target, self } = found;
        const work = await unfinishedWorkOf(
          tx,
          organizationId,
          target.membershipId,
        );
        const [sent] = await tx
          .select({ count: count() })
          .from(invitations)
          .where(
            and(
              eq(invitations.organizationId, organizationId),
              eq(invitations.invitedByMembershipId, target.membershipId),
              isNull(invitations.acceptedAt),
              isNull(invitations.withdrawnAt),
              sql`${invitations.expiresAt} > now()`,
            ),
          );

        return {
          ok: true,
          details: {
            member: publicMember(target),
            assignableRoles: assignableRoles(actor.role, target.role),
            removable: mayRemove(actor.role, target.role, self),
            unfinishedWork: {
              initiatives: work.initiatives.length,
              workstreams: work.workstreams.length,
              checkpoints: work.checkpoints.length,
              readinessChecks: work.readinessChecks.length,
              decisions: work.decisions.length,
              invitations: sent!.count,
            },
          },
        };
      });
    },

    changeRole(context, userId, role) {
      const { organizationId } = context;

      return withOutbox(db, context, async (tx, events) => {
        await lockMembership(tx, organizationId);
        const found = await parties(tx, context, userId);

        if (!found.ok) return found;

        const { actor, target } = found;

        if (!assignableRoles(actor.role, target.role).includes(role)) {
          return { ok: false, reason: 'role_not_allowed' } as const;
        }

        if (role === target.role) {
          return { ok: true, member: publicMember(target) } as const;
        }

        if (await isLastOwner(tx, organizationId, target.role)) {
          return { ok: false, reason: 'last_owner' } as const;
        }

        // While the actor's role still allows it: it may be their own.
        await withdrawInvitationsSentBy(tx, events, organizationId, {
          senderMembershipId: target.membershipId,
          actorMembershipId: actor.membershipId,
          stillMay: invitableRoles(role),
        });
        await tx
          .update(memberships)
          .set({ role, updatedAt: sql`now()` })
          .where(
            and(
              eq(memberships.organizationId, organizationId),
              eq(memberships.id, target.membershipId),
            ),
          );
        const change = { from: target.role, to: role };
        await tx.insert(activityEvents).values({
          organizationId,
          actorMembershipId: actor.membershipId,
          subjectType: 'member',
          subjectId: target.membershipId,
          type: 'member.role_changed',
          payload: change,
        });
        events.record({
          type: 'member.role_changed',
          payload: { membershipId: target.membershipId, ...change },
        });

        return {
          ok: true,
          member: publicMember({ ...target, role }),
        } as const;
      });
    },

    remove(context, userId) {
      const { organizationId } = context;

      return withOutbox<'removed' | MemberRefusal>(
        db,
        context,
        async (tx, events) => {
          await lockMembership(tx, organizationId);
          const found = await parties(tx, context, userId);

          if (!found.ok) return found.reason;

          const { actor, target, self } = found;

          if (!mayRemove(actor.role, target.role, self)) {
            return 'role_not_allowed';
          }

          if (await isLastOwner(tx, organizationId, target.role)) {
            return 'last_owner';
          }

          // Everything first: history needs an active actor, who may be the
          // one leaving.
          await unassignUnfinishedWork(tx, organizationId, {
            membershipId: target.membershipId,
            userId: target.userId,
            actorMembershipId: actor.membershipId,
          });
          await withdrawInvitationsSentBy(tx, events, organizationId, {
            senderMembershipId: target.membershipId,
            actorMembershipId: actor.membershipId,
            stillMay: [],
          });
          const type = self ? 'member.left' : 'member.removed';
          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId: actor.membershipId,
            subjectType: 'member',
            subjectId: target.membershipId,
            type,
            payload: { role: target.role },
          });
          events.record({
            type,
            payload: { membershipId: target.membershipId },
          });
          await tx
            .update(memberships)
            .set({ removedAt: sql`now()`, updatedAt: sql`now()` })
            .where(
              and(
                eq(memberships.organizationId, organizationId),
                eq(memberships.id, target.membershipId),
              ),
            );

          return 'removed';
        },
      );
    },
  };
}
