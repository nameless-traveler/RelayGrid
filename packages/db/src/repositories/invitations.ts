import { createHash } from 'node:crypto';

import { and, asc, eq, gt, isNull, ne, sql, type SQL } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import {
  withOutbox,
  type EventContext,
  type EventRecorder,
} from '../outbox.js';
import {
  activityEvents,
  invitations,
  memberships,
  organizations,
  users,
  type MembershipRole,
} from '../schema.js';

import { lockMembership } from './active-membership.js';
import {
  invitableRoles,
  invitationLimits,
  type InvitationLimits,
} from './membership-rules.js';

/** An invitation that waits to be accepted. */
export interface Invitation {
  readonly id: string;
  readonly email: string;
  readonly role: MembershipRole;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export interface NewInvitation {
  readonly email: string;
  readonly role: MembershipRole;
  /** A hash of the token in the email; the token is not stored. */
  readonly tokenHash: string;
}

export interface InvitationPage {
  readonly limit: number;
  /** The `[email]` of the last invitation already seen. */
  readonly after?: readonly [email: string] | null;
}

export type InviteRefusal =
  | 'not_a_member'
  | 'role_not_allowed'
  | 'already_member'
  | 'waiting_not_yours'
  | 'too_many_waiting'
  | 'sender_limit'
  | 'address_limit';

export type InviteResult =
  | { readonly ok: true; readonly invitation: Invitation }
  | { readonly ok: false; readonly reason: InviteRefusal };

export type WithdrawResult =
  'withdrawn' | 'not_a_member' | 'not_found' | 'role_not_allowed';

/** The person who holds a token: who they are signed in as. */
export interface Invitee {
  readonly userId: string;
  readonly email: string;
}

/** What an invitation offers to the person it was sent to. */
export interface InvitationOffer {
  readonly organization: { readonly name: string; readonly slug: string };
  readonly role: MembershipRole;
}

/**
 * `invalid`: no such token, or it was used, withdrawn, or has expired.
 * `other_address`: it waits, for someone signed in with another address.
 */
export type InvitationRefusal = 'invalid' | 'other_address';

export interface InvitationRepository {
  /**
   * Invites an address, replacing the invitation that waits for it. `send`
   * mails the token, outside any transaction, and the invitation is saved
   * once it has gone: if it throws, nothing changes. The email still counts
   * toward the limits unless the error has `nothingSent: true`.
   */
  invite(
    context: EventContext,
    input: NewInvitation,
    send: () => Promise<void>,
  ): Promise<InviteResult>;
  /** Invitations that wait and have not expired, by address. */
  list(
    context: EventContext,
    page: InvitationPage,
  ): Promise<readonly Invitation[]>;
  withdraw(context: EventContext, id: string): Promise<WithdrawResult>;
  lookup(
    invitee: Invitee,
    tokenHash: string,
  ): Promise<
    | { readonly ok: true; readonly offer: InvitationOffer }
    | { readonly ok: false; readonly reason: InvitationRefusal }
  >;
  /** Makes the invitee a member, once. */
  accept(
    invitee: Invitee,
    tokenHash: string,
  ): Promise<
    | { readonly ok: true; readonly slug: string }
    | { readonly ok: false; readonly reason: InvitationRefusal }
  >;
}

/** Aliases such as `name+tag@` reach one mailbox, so they share its limit. */
const mailboxHash = (email: string) =>
  createHash('sha256')
    .update(email.replace(/\+[^@]*(?=@)/, ''))
    .digest('hex');

/** Accepted and withdrawn invitations are over; expired ones can be replaced. */
const open = and(
  isNull(invitations.acceptedAt),
  isNull(invitations.withdrawnAt),
);
const inTime = gt(invitations.expiresAt, sql`now()`);

const invitationColumns = {
  id: invitations.id,
  email: invitations.email,
  role: invitations.role,
  createdAt: invitations.createdAt,
  expiresAt: invitations.expiresAt,
};

/** The caller's own active membership, read under the lock. */
async function actorOf(tx: Transaction, context: EventContext) {
  const [found] = await tx
    .select({ id: memberships.id, role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, context.organizationId),
        eq(memberships.userId, context.userId),
        isNull(memberships.removedAt),
      ),
    );

  return found;
}

async function end(
  tx: Transaction,
  organizationId: string,
  id: string,
  how: 'acceptedAt' | 'withdrawnAt',
): Promise<void> {
  await tx
    .update(invitations)
    .set({ [how]: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(
        eq(invitations.organizationId, organizationId),
        eq(invitations.id, id),
      ),
    );
}

/**
 * Withdraws the waiting invitations a member sent for roles they may no longer
 * invite, with their history. Call it under `lockMembership`, before the
 * sender's membership ends.
 */
export async function withdrawInvitationsSentBy(
  tx: Transaction,
  events: EventRecorder,
  organizationId: string,
  {
    senderMembershipId,
    actorMembershipId,
    stillMay,
  }: {
    readonly senderMembershipId: string;
    readonly actorMembershipId: string;
    readonly stillMay: readonly MembershipRole[];
  },
): Promise<void> {
  const sent = await tx
    .select({ id: invitations.id, role: invitations.role })
    .from(invitations)
    .where(
      and(
        eq(invitations.organizationId, organizationId),
        eq(invitations.invitedByMembershipId, senderMembershipId),
        open,
        inTime,
      ),
    )
    .for('update');

  for (const { id, role } of sent) {
    if (stillMay.includes(role)) continue;

    await end(tx, organizationId, id, 'withdrawnAt');
    await tx.insert(activityEvents).values({
      organizationId,
      actorMembershipId,
      subjectType: 'invitation',
      subjectId: id,
      type: 'invitation.withdrawn',
      payload: { role },
    });
    events.record({
      type: 'invitation.withdrawn',
      payload: { invitationId: id, role },
    });
  }
}

export function createInvitationRepository(
  db: Database,
  limits: InvitationLimits = invitationLimits,
): InvitationRepository {
  /** The organization of the invitation a token names, whatever its state. */
  async function organizationOf(
    userId: string,
    tokenHash: string,
  ): Promise<string | undefined> {
    return withContext(
      db,
      { userId, invitationTokenHash: tokenHash },
      async (tx) => {
        const [found] = await tx
          .select({ organizationId: invitations.organizationId })
          .from(invitations)
          .where(eq(invitations.tokenHash, tokenHash));

        return found?.organizationId;
      },
    );
  }

  /** The waiting invitation a token names, if it is for this person. */
  async function offered(
    tx: Transaction,
    organizationId: string,
    invitee: Invitee,
    tokenHash: string,
    lock: boolean,
  ) {
    const query = tx
      .select({
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
      })
      .from(invitations)
      .where(
        and(
          eq(invitations.organizationId, organizationId),
          eq(invitations.tokenHash, tokenHash),
          open,
          inTime,
        ),
      );
    const [found] = await (lock ? query.for('update') : query);

    if (!found) return { ok: false, reason: 'invalid' } as const;

    return found.email === invitee.email.toLowerCase()
      ? ({ ok: true, invitation: found } as const)
      : ({ ok: false, reason: 'other_address' } as const);
  }

  /** Whether the caller may invite this address now, and what it replaces. */
  async function mayInvite(
    tx: Transaction,
    context: EventContext,
    email: string,
    role: MembershipRole,
  ) {
    const { organizationId } = context;
    const no = (reason: InviteRefusal) => ({ ok: false, reason }) as const;

    await lockMembership(tx, organizationId);
    const actor = await actorOf(tx, context);

    if (!actor) return no('not_a_member');

    const allowed = invitableRoles(actor.role);

    if (!allowed.includes(role)) return no('role_not_allowed');

    const [member] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          isNull(memberships.removedAt),
          eq(sql`lower(${users.email})`, email),
        ),
      );

    if (member) return no('already_member');

    const here = and(
      eq(invitations.organizationId, organizationId),
      open,
    ) as SQL;
    const [waiting] = await tx
      .select({
        id: invitations.id,
        role: invitations.role,
        expired: sql<boolean>`${invitations.expiresAt} <= now()`,
      })
      .from(invitations)
      .where(and(here, eq(invitations.email, email)))
      .for('update');

    // Nobody replaces what they could not withdraw; an expired one is over.
    if (waiting && !waiting.expired && !allowed.includes(waiting.role)) {
      return no('waiting_not_yours');
    }

    const others = await tx
      .select({ id: invitations.id })
      .from(invitations)
      .where(and(here, inTime, ne(invitations.email, email)));

    if (others.length >= limits.waitingPerOrganization) {
      return no('too_many_waiting');
    }

    return { ok: true, actorId: actor.id, replaces: waiting?.id } as const;
  }

  return {
    async invite(context, input, send) {
      const { organizationId } = context;
      const email = input.email.toLowerCase();
      const addressHash = mailboxHash(email);

      // May it be sent? If so, this takes one of the day's emails.
      const refused = await withContext(db, context, async (tx) => {
        const checked = await mayInvite(tx, context, email, input.role);

        if (!checked.ok) return checked.reason;

        const claim = await tx.execute<{ refused: string | null }>(
          sql`select claim_invitation_email(${addressHash}, ${limits.perSenderPerDay}, ${limits.perAddressPerDay}) as refused`,
        );
        const limit = claim.rows[0]?.refused;

        if (!limit) return undefined;

        return limit === 'sender' ? 'sender_limit' : 'address_limit';
      });

      if (refused) return { ok: false, reason: refused };

      try {
        // No transaction is open: a slow mail server holds nothing up.
        await send();
      } catch (error) {
        // A timeout may come after the email has gone, so it stays counted.
        if ((error as { nothingSent?: unknown }).nothingSent === true) {
          await withContext(db, context, (tx) =>
            tx.execute(sql`select release_invitation_email(${addressHash})`),
          );
        }

        throw error;
      }

      return withOutbox<InviteResult>(db, context, async (tx, events) => {
        // Again: it may have changed while the email was on its way. The link
        // in that email then leads nowhere.
        const checked = await mayInvite(tx, context, email, input.role);

        if (!checked.ok) return checked;

        if (checked.replaces) {
          await end(tx, organizationId, checked.replaces, 'withdrawnAt');
        }

        const [invitation] = await tx
          .insert(invitations)
          .values({
            organizationId,
            email,
            role: input.role,
            tokenHash: input.tokenHash,
            invitedByMembershipId: checked.actorId,
            expiresAt: sql`now() + make_interval(days => ${limits.lifetimeDays})`,
          })
          .returning(invitationColumns);

        // No address: activity and events hold no personal data.
        await tx.insert(activityEvents).values({
          organizationId,
          actorMembershipId: checked.actorId,
          subjectType: 'invitation',
          subjectId: invitation!.id,
          type: 'invitation.created',
          payload: {
            role: input.role,
            ...(checked.replaces ? { replaced: checked.replaces } : {}),
          },
        });
        events.record({
          type: 'invitation.created',
          payload: { invitationId: invitation!.id, role: input.role },
        });

        return { ok: true, invitation: invitation! };
      });
    },

    list(context, { limit, after }) {
      return withContext(db, context, (tx) =>
        tx
          .select(invitationColumns)
          .from(invitations)
          .where(
            and(
              eq(invitations.organizationId, context.organizationId),
              open,
              inTime,
              after ? gt(invitations.email, after[0]) : undefined,
            ),
          )
          .orderBy(asc(invitations.email))
          .limit(limit),
      );
    },

    withdraw(context, id) {
      const { organizationId } = context;

      return withOutbox<WithdrawResult>(db, context, async (tx, events) => {
        await lockMembership(tx, organizationId);
        const actor = await actorOf(tx, context);

        if (!actor) return 'not_a_member';

        const [waiting] = await tx
          .select({ role: invitations.role })
          .from(invitations)
          .where(
            and(
              eq(invitations.organizationId, organizationId),
              eq(invitations.id, id),
              open,
              inTime,
            ),
          )
          .for('update');

        if (!waiting) return 'not_found';

        if (!invitableRoles(actor.role).includes(waiting.role)) {
          return 'role_not_allowed';
        }

        await end(tx, organizationId, id, 'withdrawnAt');
        await tx.insert(activityEvents).values({
          organizationId,
          actorMembershipId: actor.id,
          subjectType: 'invitation',
          subjectId: id,
          type: 'invitation.withdrawn',
          payload: { role: waiting.role },
        });
        events.record({
          type: 'invitation.withdrawn',
          payload: { invitationId: id, role: waiting.role },
        });

        return 'withdrawn';
      });
    },

    async lookup(invitee, tokenHash) {
      const organizationId = await organizationOf(invitee.userId, tokenHash);

      if (!organizationId) return { ok: false, reason: 'invalid' };

      return withContext(
        db,
        { userId: invitee.userId, organizationId },
        async (tx) => {
          const found = await offered(
            tx,
            organizationId,
            invitee,
            tokenHash,
            false,
          );

          if (!found.ok) return found;

          const [organization] = await tx
            .select({ name: organizations.name, slug: organizations.slug })
            .from(organizations)
            .where(eq(organizations.id, organizationId));

          return {
            ok: true,
            offer: {
              organization: organization!,
              role: found.invitation.role,
            },
          };
        },
      );
    },

    async accept(invitee, tokenHash) {
      const organizationId = await organizationOf(invitee.userId, tokenHash);

      if (!organizationId) return { ok: false, reason: 'invalid' };

      const context = { userId: invitee.userId, organizationId };

      return withOutbox(db, context, async (tx, events) => {
        await lockMembership(tx, organizationId);
        const found = await offered(
          tx,
          organizationId,
          invitee,
          tokenHash,
          true,
        );

        if (!found.ok) return found;

        const { id, role } = found.invitation;
        const [before] = await tx
          .select({ id: memberships.id, removedAt: memberships.removedAt })
          .from(memberships)
          .where(
            and(
              eq(memberships.organizationId, organizationId),
              eq(memberships.userId, invitee.userId),
            ),
          );
        let joined: string | undefined;

        if (!before) {
          const [added] = await tx
            .insert(memberships)
            .values({ organizationId, userId: invitee.userId, role })
            .returning({ id: memberships.id });
          joined = added!.id;
        } else if (before.removedAt !== null) {
          // Back again: the same membership, so their history is still theirs.
          await tx
            .update(memberships)
            .set({ removedAt: null, role, updatedAt: sql`now()` })
            .where(
              and(
                eq(memberships.organizationId, organizationId),
                eq(memberships.id, before.id),
              ),
            );
          joined = before.id;
        }
        // Someone already a member keeps their role.

        await end(tx, organizationId, id, 'acceptedAt');

        if (joined) {
          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId: joined,
            subjectType: 'member',
            subjectId: joined,
            type: 'member.joined',
            payload: { role, invitationId: id },
          });
          events.record({
            type: 'member.joined',
            payload: { membershipId: joined, role },
          });
        }

        const [organization] = await tx
          .select({ slug: organizations.slug })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        return { ok: true, slug: organization!.slug } as const;
      });
    },
  };
}
