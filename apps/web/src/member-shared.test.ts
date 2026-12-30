import { describe, expect, it } from 'vitest';

import {
  memberProblem,
  notSaved,
  removalText,
  roleHint,
} from './member-shared';

const none = {
  initiatives: 0,
  workstreams: 0,
  checkpoints: 0,
  readinessChecks: 0,
  decisions: 0,
  invitations: 0,
};

describe('removalText', () => {
  it('says what a removal unassigns and withdraws', () => {
    expect(
      removalText(
        {
          initiatives: 1,
          workstreams: 2,
          checkpoints: 1,
          readinessChecks: 3,
          decisions: 1,
          invitations: 2,
        },
        false,
      ),
    ).toBe(
      'Removing them takes them off their unfinished work: 1 initiative, 2 workstreams, 1 checkpoint, 3 readiness checks and 1 decision. Finished work keeps their name. 2 waiting invitations they sent are withdrawn. They lose access at once.',
    );
  });

  it('speaks to the person who leaves', () => {
    expect(removalText({ ...none, checkpoints: 2, invitations: 1 }, true)).toBe(
      'Leaving takes you off your unfinished work: 2 checkpoints. Finished work keeps your name. 1 waiting invitation you sent is withdrawn. You lose access at once.',
    );
  });

  it.each([
    [
      false,
      'They have no unfinished work. Finished work keeps their name. They lose access at once.',
    ],
    [
      true,
      'You have no unfinished work. Finished work keeps your name. You lose access at once.',
    ],
  ])('says when there is none (self: %s)', (self, text) => {
    expect(removalText(none, self)).toBe(text);
  });
});

describe('roleHint', () => {
  it('says nothing for the role they have, or one that takes nothing away', () => {
    expect(roleHint('viewer', 'viewer', 3, false)).toBeUndefined();
    expect(roleHint('viewer', 'contributor', 0, false)).toBeUndefined();
    expect(roleHint('operator', 'owner', 3, false)).toBeUndefined();
  });

  it('warns what a viewer cannot do, and which invitations end', () => {
    expect(roleHint('contributor', 'viewer', 0, false)).toBe(
      'A viewer keeps the work assigned to them, but cannot record results or add files.',
    );
    expect(roleHint('owner', 'viewer', 1, true)).toBe(
      'As a viewer you keep your work, but cannot record results or add files. Waiting invitations that the new role could not send are withdrawn.',
    );
    expect(roleHint('owner', 'operator', 1, false)).toBe(
      'Waiting invitations that the new role could not send are withdrawn.',
    );
  });
});

describe('memberProblem', () => {
  const refused = (status: number, code: string) =>
    memberProblem(
      new Response(
        JSON.stringify({
          error: { code, message: 'x', correlationId: 'c' },
        }),
        { status },
      ),
    );

  it.each([
    [
      409,
      'last_owner',
      'An organization needs at least one owner. Make someone else an owner first.',
    ],
    [403, 'forbidden', 'Your role does not allow that.'],
    [404, 'not_found', 'They are no longer a member.'],
    [500, 'internal_error', notSaved],
  ])('words a %i %s', async (status, code, words) => {
    expect(await refused(status, code)).toBe(words);
  });

  it('copes with an answer that is not the API’s', async () => {
    expect(await memberProblem(new Response('nope', { status: 502 }))).toBe(
      notSaved,
    );
  });
});
