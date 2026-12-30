import { createHash, randomBytes } from 'node:crypto';

/** A new invitation token: 32 random bytes, which nobody can guess. */
export function newInvitationToken(): string {
  return randomBytes(32).toString('base64url');
}

/** What is stored and looked up instead of the token. */
export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
