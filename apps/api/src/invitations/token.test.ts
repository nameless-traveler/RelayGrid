import { describe, expect, it } from 'vitest';

import { invitationTokenSchema } from '@relaygrid/contracts';

import { hashInvitationToken, newInvitationToken } from './token.js';

describe('invitation tokens', () => {
  it('are new each time, and pass the contract', () => {
    const tokens = new Set(Array.from({ length: 50 }, newInvitationToken));

    expect(tokens.size).toBe(50);

    for (const token of tokens) {
      expect(invitationTokenSchema.safeParse(token).success).toBe(true);
    }
  });

  it('are stored as their SHA-256', () => {
    expect(hashInvitationToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
