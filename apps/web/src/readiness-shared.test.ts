import { describe, expect, it } from 'vitest';

import {
  checkCommands,
  checkpointCountsText,
  checksHref,
  decisionCommandsFor,
  decisionsHref,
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
    expect(names(checkCommands('passed'))).toEqual(['fail', 'reset']);
    expect(names(checkCommands('failed'))).toEqual(['pass', 'reset']);
    expect(names(decisionCommandsFor('open'))).toEqual(['decide', 'cancel']);
    expect(names(decisionCommandsFor('decided'))).toEqual(['reopen']);
    expect(names(decisionCommandsFor('cancelled'))).toEqual(['reopen']);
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
