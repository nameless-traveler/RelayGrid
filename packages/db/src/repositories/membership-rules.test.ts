import { describe, expect, it } from 'vitest';

import {
  assignableRoles,
  invitableRoles,
  invitationLimits,
  mayRemove,
} from './membership-rules.js';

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

describe('member rules', () => {
  it.each([
    ['owner', 'owner', ['owner', 'operator', 'contributor', 'viewer']],
    ['owner', 'viewer', ['owner', 'operator', 'contributor', 'viewer']],
    ['operator', 'contributor', ['contributor', 'viewer']],
    ['operator', 'viewer', ['contributor', 'viewer']],
    ['operator', 'operator', []],
    ['operator', 'owner', []],
    ['contributor', 'viewer', []],
    ['viewer', 'viewer', []],
  ] as const)('lets an %s give a %s %j', (actor, current, roles) => {
    expect(assignableRoles(actor, current)).toEqual(roles);
  });

  it.each([
    ['owner', 'owner', false, true],
    ['operator', 'viewer', false, true],
    ['operator', 'operator', false, false],
    ['operator', 'owner', false, false],
    ['contributor', 'viewer', false, false],
    ['viewer', 'viewer', true, true],
    ['operator', 'operator', true, true],
  ] as const)('%s removing a %s (self: %s): %s', (actor, target, self, may) => {
    expect(mayRemove(actor, target, self)).toBe(may);
  });
});
