import { describe, expect, it } from 'vitest';

import {
  checkCommands,
  checkpointCountsText,
  checksHref,
  decisionCommandsFor,
  decisionsHref,
  outcomeText,
  reviewerText,
  reviewText,
  reviewTimeText,
  testingText,
} from './readiness-shared';

const names = (commands: ReadonlyArray<{ name: string }>) =>
  commands.map((command) => command.name);

describe('testingText', () => {
  it('says partially tested only when some passed and others are pending', () => {
    expect(testingText({ passed: 3, failed: 0, pending: 5 })).toBe(
      'Partially tested: 3 of 8 checks passed, 0 failed, 5 pending.',
    );
    expect(testingText({ passed: 1, failed: 1, pending: 1 })).toContain(
      'Partially tested',
    );
    expect(testingText({ passed: 0, failed: 0, pending: 2 })).toBe(
      '0 of 2 checks passed, 0 failed, 2 pending.',
    );
    expect(testingText({ passed: 1, failed: 1, pending: 0 })).toBe(
      '1 of 2 checks passed, 1 failed, 0 pending.',
    );
    expect(testingText({ passed: 1, failed: 0, pending: 0 })).toBe(
      '1 of 1 check passed, 0 failed, 0 pending.',
    );
    expect(testingText({ passed: 0, failed: 0, pending: 0 })).toBe(
      'There are no readiness checks to count.',
    );
  });
});

describe('counts, commands, and addresses', () => {
  it('counts checkpoints by level, and says when there are none', () => {
    expect(
      checkpointCountsText({
        blocked: 1,
        at_risk: 2,
        on_track: 3,
        closed: 4,
      }),
    ).toBe('Checkpoints: 1 blocked, 2 at risk, 3 on track, 4 closed.');
    expect(
      checkpointCountsText({
        blocked: 0,
        at_risk: 0,
        on_track: 0,
        closed: 0,
      }),
    ).toBe('There are no checkpoints to count.');
  });

  it('offers only the commands that change something', () => {
    expect(names(checkCommands('pending'))).toEqual(['pass', 'fail']);
    expect(names(checkCommands('passed'))).toEqual(['pass', 'fail', 'reset']);
    expect(names(checkCommands('failed'))).toEqual(['pass', 'fail', 'reset']);
    expect(names(decisionCommandsFor('open'))).toEqual(['decide', 'cancel']);
    expect(names(decisionCommandsFor('decided'))).toEqual(['reopen']);
    expect(names(decisionCommandsFor('cancelled'))).toEqual(['reopen']);
  });

  it('words a review, naming the reader only as themselves', () => {
    expect(reviewText('failed', 'a1b2')).toBe('Failed on version a1b2');
    expect(reviewText('reset', null)).toBe('Reset to pending');
    expect(reviewerText({ name: 'Asha' }, true)).toBe('Reviewed by Asha');
    expect(reviewerText({ name: 'Asha' }, false)).toBe('Reviewed by you');
    expect(reviewerText(null, false)).toBe('Reviewed by another member');

    // A reviewer who has left is marked, for those who see names.
    const former = { u1: 'Asha (former member)' };
    const reviewer = { userId: 'u1', name: 'Asha' };
    expect(reviewerText(reviewer, true, former)).toBe(
      'Reviewed by Asha (former member)',
    );
    expect(reviewerText(reviewer, false, former)).toBe('Reviewed by you');
    expect(reviewerText({ userId: 'u2', name: 'Bo' }, true, former)).toBe(
      'Reviewed by Bo',
    );
    expect(reviewTimeText('2026-01-02T23:05:59Z')).toBe(
      '2 January 2026, 23:05 UTC',
    );
  });

  it('says which version a result was recorded on', () => {
    expect(outcomeText('passed', null)).toBe('Passed');
    expect(outcomeText('passed', 'a1b2')).toBe('Passed on version a1b2');
    expect(outcomeText('failed', 'a1b2')).toBe('Failed on version a1b2');
    expect(outcomeText('pending', 'a1b2')).toBe(
      'Pending. Last tested on version a1b2',
    );
  });

  it('puts a cursor in the list’s own parameter', () => {
    expect(checksHref('acme', 'i1', 'w1', 'c1', 'a=b')).toBe(
      '/orgs/acme/initiatives/i1/workstreams/w1/checkpoints/c1?checks=a%3Db',
    );
    expect(decisionsHref('acme', 'i1', 'x')).toBe(
      '/orgs/acme/initiatives/i1?decisions=x',
    );
  });
});
