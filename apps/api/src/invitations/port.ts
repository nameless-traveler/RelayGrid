import type { MembershipRole } from '@relaygrid/db';

export type { InvitationRepository as InvitationService } from '@relaygrid/db';

export interface InvitationMessage {
  readonly email: string;
  /** Whoever holds it, signed in as `email`, can join. Never log it. */
  readonly token: string;
  readonly organizationName: string;
  readonly role: MembershipRole;
}

export type SendInvitation = (message: InvitationMessage) => Promise<void>;
