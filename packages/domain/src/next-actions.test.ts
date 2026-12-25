import { describe, expect, it } from 'vitest';

import {
  listNextActions,
  type MemberCheckpointFacts,
  type MemberFacts,
} from './next-actions.js';

const today = '2026-05-10';
const initiative = { id: 'i', name: 'Launch', status: 'active' as const };

const checkpoint = (
  id: string,
  more: Partial<MemberCheckpointFacts> = {},
): MemberCheckpointFacts => ({
  id,
  title: id,
  workstreamId: 'w',
  status: 'not_started',
  dueDate: null,
  checks: [],
  blockers: [],
  initiative,
  assigned: true,
  ownedCheckIds: [],
  ...more,
});

const queue = (facts: Partial<MemberFacts>) =>
  listNextActions({ checkpoints: [], decisions: [], ...facts }, today);

const groups = (facts: Partial<MemberFacts>) =>
  queue(facts).map(({ id, group }) => `${id}:${group}`);

const unfinished = { id: 'b', title: 'b', status: 'in_progress' as const };
const check = (id: string, outcome: 'pending' | 'passed' | 'failed') => ({
  id,
  title: id,
  outcome,
});

describe('listNextActions', () => {
  it('lists what needs attention, then what is due soon, ready, and waiting', () => {
    expect(
      groups({
        checkpoints: [
          checkpoint('waits', {
            blockers: [unfinished],
            dueDate: '2026-05-11',
          }),
          checkpoint('later', { dueDate: '2026-05-18' }),
          checkpoint('undated'),
          checkpoint('soon', { dueDate: '2026-05-17' }),
          checkpoint('today', { dueDate: today }),
          checkpoint('overdue', {
            dueDate: '2026-05-09',
            blockers: [unfinished],
          }),
          checkpoint('failed', { checks: [check('c', 'failed')] }),
          checkpoint('dropped', {
            blockers: [{ ...unfinished, status: 'cancelled' }],
          }),
        ],
      }),
    ).toEqual([
      'overdue:attention',
      'dropped:attention',
      'failed:attention',
      'today:due_soon',
      'soon:due_soon',
      'later:ready',
      'undated:ready',
      'waits:waiting',
    ]);
  });

  it('lists the checks a member owns, even on a checkpoint that waits', () => {
    const items = queue({
      checkpoints: [
        checkpoint('gate', {
          assigned: false,
          ownedCheckIds: ['mine', 'done', 'broke'],
          blockers: [unfinished],
          checks: [
            check('mine', 'pending'),
            check('done', 'passed'),
            check('broke', 'failed'),
            check('theirs', 'failed'),
          ],
        }),
      ],
    });

    expect(items.map(({ id, group }) => `${id}:${group}`)).toEqual([
      'broke:attention',
      'mine:ready',
    ]);
    // Why: what holds the checkpoint, and no other check's result.
    expect(items[1]!.reasons.map(({ code }) => code)).toEqual([
      'blocker_unfinished',
    ]);
    expect(items[0]!.reasons.map(({ record }) => record.id)).toEqual([
      'broke',
      'b',
    ]);
    expect(items[0]).toMatchObject({
      because: 'you_own_it',
      checkpoint: { id: 'gate' },
    });
  });

  it('lists open decisions and says when one is overdue', () => {
    const items = queue({
      decisions: [
        { id: 'new', title: 'new', dueDate: null, initiative },
        { id: 'old', title: 'old', dueDate: '2026-05-01', initiative },
      ],
    });

    expect(items.map(({ id, group }) => `${id}:${group}`)).toEqual([
      'old:attention',
      'new:ready',
    ]);
    expect(items[0]!.reasons[0]!.code).toBe('decision_overdue');
  });

  it('leaves out finished work and finished initiatives', () => {
    const over = { ...initiative, status: 'cancelled' as const };

    expect(
      queue({
        checkpoints: [
          checkpoint('done', { status: 'completed' }),
          checkpoint('shelved', { initiative: over }),
        ],
        decisions: [{ id: 'd', title: 'd', dueDate: null, initiative: over }],
      }),
    ).toEqual([]);
  });
});
