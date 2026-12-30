import { membershipRoles, type MembershipRole } from '../schema.js';

/** The limits of invitations (RG-011), chosen by the owner. */
export const invitationLimits = {
  /** Invitation emails in a day that one person can cause, in all organizations. */
  perSenderPerDay: 20,
  /** Invitation emails in a day to one address, from anyone. */
  perAddressPerDay: 3,
  /** Invitations waiting to be accepted in one organization. */
  waitingPerOrganization: 50,
  lifetimeDays: 7,
} as const;

export type InvitationLimits = {
  readonly [Name in keyof typeof invitationLimits]: number;
};

/**
 * The roles a member may invite: an owner any, an operator contributors and
 * viewers, nobody else any. Whoever may invite a role may also withdraw or
 * replace an invitation to it.
 */
export function invitableRoles(
  actor: MembershipRole,
): readonly MembershipRole[] {
  switch (actor) {
    case 'owner':
      return membershipRoles;
    case 'operator':
      return ['contributor', 'viewer'];
    default:
      return [];
  }
}

/**
 * The roles `actor` may give a member whose role is `current`; none means they
 * may not change them. A member is managed by whoever may invite their role.
 */
export function assignableRoles(
  actor: MembershipRole,
  current: MembershipRole,
): readonly MembershipRole[] {
  const managed = invitableRoles(actor);

  return managed.includes(current) ? managed : [];
}

/** Anyone removes themselves; others are removed by whoever manages them. */
export function mayRemove(
  actor: MembershipRole,
  target: MembershipRole,
  self: boolean,
): boolean {
  return self || invitableRoles(actor).includes(target);
}
