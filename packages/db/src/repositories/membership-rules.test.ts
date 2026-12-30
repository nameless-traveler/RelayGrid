import { describe, expect, it } from 'vitest';

import { invitableRoles, invitationLimits } from './membership-rules.js';

describe('invitation rules', () => {
  it.each([
    ['owner', ['owner', 'operator', 'contributor', 'viewer']],
    ['operator', ['contributor', 'viewer']],
    ['contributor', []],
    ['viewer', []],
  ] as const)('lets an %s invite %j', (actor, roles) => {
    expect(invitableRoles(actor)).toEqual(roles);
  });

  it('keeps the limits the owner chose', () => {
    expect(invitationLimits).toEqual({
      perSenderPerDay: 20,
      perAddressPerDay: 3,
      waitingPerOrganization: 50,
      lifetimeDays: 7,
    });
  });
});
