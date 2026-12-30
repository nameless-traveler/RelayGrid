import { errorBodySchema, type InvitationRole } from '@relaygrid/contracts';

/** The address of the page an invitation email opens. */
export function acceptPath(token: string): string {
  return `/invitations/accept?token=${encodeURIComponent(token)}`;
}

export const roleNames: Record<InvitationRole, string> = {
  owner: 'owner',
  operator: 'operator',
  contributor: 'contributor',
  viewer: 'viewer',
};

/** The words for a refused invitation, by its code (ADR 0007). */
const refusals: Record<string, string> = {
  already_member: 'That address already belongs to a member.',
  invitation_waiting:
    'An invitation is waiting for that address, and your role cannot replace it.',
  too_many_invitations:
    'Too many invitations are waiting. Withdraw one, or wait for one to expire.',
  invitation_sender_limit:
    'You have sent as many invitation emails as you can today. Try again tomorrow.',
  invitation_address_limit:
    'No more invitation emails can be sent to that address today. Try again tomorrow.',
  email_not_sent:
    'The email may not have gone, so nothing was saved. Try again in a few minutes.',
  forbidden: 'Your role does not allow that.',
};

export const emailProblem = 'Enter an email address, like name@example.com.';
export const inviteFailed =
  'We could not send the invitation. Check your connection and try again.';

export type InviteOutcome =
  | { kind: 'sent' }
  | { kind: 'signed_out' }
  | { kind: 'email'; problem: string }
  | { kind: 'failed'; problem: string };

/** What the answer to `POST .../invitations` means for the form. */
export async function inviteOutcome(
  response: Response,
): Promise<InviteOutcome> {
  if (response.status === 201) return { kind: 'sent' };
  if (response.status === 401) return { kind: 'signed_out' };

  const body = errorBodySchema.safeParse(
    await response.json().catch(() => undefined),
  );
  const code = body.success ? body.data.error.code : '';

  if (body.success && body.data.error.fields?.[0]?.path === 'email') {
    return { kind: 'email', problem: emailProblem };
  }

  return { kind: 'failed', problem: refusals[code] ?? inviteFailed };
}
