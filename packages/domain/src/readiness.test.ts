import { describe, expect, it } from 'vitest';

import {
  summarizeCheckpoint,
  summarizeInitiative,
  type CheckpointFacts,
  type InitiativeFacts,
} from './readiness.js';

const today = '2027-03-10';

const checkpoint = (facts: Partial<CheckpointFacts> = {}): CheckpointFacts => ({
  id: 'cp',
  title: 'Customs cleared',
  workstreamId: 'ws',
  status: 'not_started',
  dueDate: null,
  checks: [],
  blockers: [],
  ...facts,
});

const check = (outcome: 'pending' | 'passed' | 'failed', id = outcome) => ({
  id,
  title: `Check ${id}`,
  outcome,
});

const blocker = (status: CheckpointFacts['status'], id = status) => ({
  id,
  title: `Blocker ${id}`,
  status,
});

const codes = (facts: Partial<CheckpointFacts>) => {
  const summary = summarizeCheckpoint(checkpoint(facts), today);

  return [summary.level, ...summary.reasons.map((reason) => reason.code)];
};

describe('the readiness of a checkpoint', () => {
  it('is on track with nothing against it, and counts its checks', () => {
    expect(
      summarizeCheckpoint(
        checkpoint({
          checks: [check('passed'), check('pending'), check('passed', 'two')],
          blockers: [blocker('completed')],
        }),
        today,
      ),
    ).toEqual({
      level: 'on_track',
      checks: { passed: 2, failed: 0, pending: 1 },
      reasons: [],
    });
  });

  it('is blocked by a failed check, naming it and the checkpoint held back', () => {
    expect(
      summarizeCheckpoint(checkpoint({ checks: [check('failed')] }), today)
        .reasons,
    ).toEqual([
      {
        code: 'check_failed',
        level: 'blocked',
        record: {
          type: 'readiness_check',
          id: 'failed',
          title: 'Check failed',
        },
        checkpoint: { id: 'cp', title: 'Customs cleared', workstreamId: 'ws' },
      },
    ]);
  });

  it('is blocked by every unfinished blocker', () => {
    expect(
      codes({
        blockers: [blocker('not_started'), blocker('in_progress')],
      }),
    ).toEqual(['blocked', 'blocker_unfinished', 'blocker_unfinished']);
  });

  it('is at risk, not blocked, when a blocker was cancelled', () => {
    expect(codes({ blockers: [blocker('cancelled')] })).toEqual([
      'at_risk',
      'blocker_cancelled',
    ]);
  });

  it.each([
    ['2027-03-09', ['at_risk', 'checkpoint_overdue', 'check_pending']],
    ['2027-03-10', ['at_risk', 'check_pending']],
    ['2027-03-17', ['at_risk', 'check_pending']],
    ['2027-03-18', ['on_track']],
    [null, ['on_track']],
  ])(
    'with a pending check and the due date %s, on 2027-03-10',
    (dueDate, expected) => {
      expect(codes({ dueDate, checks: [check('pending')] })).toEqual(expected);
    },
  );

  it('counts the seven days across the end of a month', () => {
    const summary = summarizeCheckpoint(
      checkpoint({ dueDate: '2027-03-04', checks: [check('pending')] }),
      '2027-02-25',
    );

    expect(summary.level).toBe('at_risk');
  });

  it('is at risk when overdue with nothing else wrong', () => {
    expect(codes({ dueDate: '2027-01-01' })).toEqual([
      'at_risk',
      'checkpoint_overdue',
    ]);
  });

  it.each(['completed', 'cancelled'] as const)(
    'is closed once %s, whatever else is true',
    (status) => {
      expect(
        codes({
          status,
          dueDate: '2027-01-01',
          checks: [check('failed'), check('pending')],
          blockers: [blocker('not_started')],
        }),
      ).toEqual(['closed']);
    },
  );

  it('lists blocking reasons first, then by kind and title', () => {
    expect(
      summarizeCheckpoint(
        checkpoint({
          dueDate: '2027-03-01',
          checks: [
            check('pending', 'p'),
            check('failed', 'z'),
            check('failed', 'a'),
          ],
          blockers: [blocker('cancelled', 'x'), blocker('in_progress', 'y')],
        }),
        today,
      ).reasons.map((reason) => `${reason.code}:${reason.record.id}`),
    ).toEqual([
      'check_failed:a',
      'check_failed:z',
      'blocker_unfinished:y',
      'blocker_cancelled:x',
      'checkpoint_overdue:cp',
      'check_pending:p',
    ]);
  });
});

describe('the readiness of an initiative', () => {
  const initiative = (
    facts: Partial<InitiativeFacts> = {},
  ): InitiativeFacts => ({
    id: 'in',
    name: 'Launch',
    status: 'active',
    dueDate: null,
    checkpoints: [],
    decisions: [],
    ...facts,
  });
  const decision = (
    state: 'open' | 'decided' | 'cancelled',
    dueDate: string | null,
    id: string = state,
  ) => ({ id, title: `Decision ${id}`, state, dueDate });

  it('is on track when empty', () => {
    expect(summarizeInitiative(initiative(), today)).toEqual({
      level: 'on_track',
      checkpoints: { closed: 0, blocked: 0, at_risk: 0, on_track: 0 },
      reasons: [],
    });
  });

  it('takes the most severe of its checkpoints and counts them by level', () => {
    const summary = summarizeInitiative(
      initiative({
        checkpoints: [
          checkpoint({ id: 'a' }),
          checkpoint({ id: 'b', status: 'completed' }),
          checkpoint({ id: 'c', dueDate: '2027-01-01' }),
          checkpoint({ id: 'd', checks: [check('failed')] }),
        ],
      }),
      today,
    );

    expect(summary.level).toBe('blocked');
    expect(summary.checkpoints).toEqual({
      closed: 1,
      blocked: 1,
      at_risk: 1,
      on_track: 1,
    });
    expect(summary.reasons.map((reason) => reason.code)).toEqual([
      'check_failed',
      'checkpoint_overdue',
    ]);
  });

  it('is at risk from an open decision only once its date has passed', () => {
    const summary = summarizeInitiative(
      initiative({
        decisions: [
          decision('open', '2027-03-09', 'late'),
          decision('open', today, 'today'),
          decision('open', null, 'undated'),
          decision('decided', '2027-01-01'),
          decision('cancelled', '2027-01-01'),
        ],
      }),
      today,
    );

    expect(summary.level).toBe('at_risk');
    expect(summary.reasons).toEqual([
      {
        code: 'decision_overdue',
        level: 'at_risk',
        record: { type: 'decision', id: 'late', title: 'Decision late' },
        checkpoint: null,
      },
    ]);
  });

  it('is at risk past its own due date, and not on the day itself', () => {
    expect(
      summarizeInitiative(initiative({ dueDate: today }), today).level,
    ).toBe('on_track');
    expect(
      summarizeInitiative(initiative({ dueDate: '2027-03-09' }), today).reasons,
    ).toMatchObject([
      { code: 'initiative_overdue', record: { id: 'in', title: 'Launch' } },
    ]);
  });

  it.each(['completed', 'cancelled'] as const)(
    'is closed once %s, and still counts its checkpoints',
    (status) => {
      const summary = summarizeInitiative(
        initiative({
          status,
          dueDate: '2027-01-01',
          checkpoints: [checkpoint({ checks: [check('failed')] })],
          decisions: [decision('open', '2027-01-01')],
        }),
        today,
      );

      expect(summary).toMatchObject({ level: 'closed', reasons: [] });
      expect(summary.checkpoints.blocked).toBe(1);
    },
  );
});
