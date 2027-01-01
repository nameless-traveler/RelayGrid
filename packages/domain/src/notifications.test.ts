import { describe, expect, it } from 'vitest';

import { notificationAudiences } from './notifications.js';

const assignees = (checkpointId: string) => ({
  kind: 'assignees',
  checkpointId,
});

describe('notificationAudiences', () => {
  it.each(['created', 'updated', 'started', 'reopened'])(
    'tells the assignees when a checkpoint is %s',
    (verb) => {
      expect(
        notificationAudiences(`checkpoint.${verb}`, { checkpointId: 'c' }),
      ).toEqual([assignees('c')]);
    },
  );

  it('also tells those waiting when a checkpoint is completed', () => {
    expect(
      notificationAudiences('checkpoint.completed', { checkpointId: 'c' }),
    ).toEqual([{ kind: 'waiting_on', checkpointId: 'c' }, assignees('c')]);
  });

  it('tells the assignees of a cancelled checkpoint first, then those waiting on it', () => {
    expect(
      notificationAudiences('checkpoint.cancelled', { checkpointId: 'c' }),
    ).toEqual([
      assignees('c'),
      { kind: 'waiting_on', checkpointId: 'c', cancelled: true },
    ]);
  });

  it('also looks for who was taken off when the assignees changed', () => {
    const update = {
      checkpointId: 'c',
      changedFields: ['title', 'assigneeUserIds'],
      activityId: 'h',
    };

    expect(notificationAudiences('checkpoint.updated', update)).toEqual([
      assignees('c'),
      { kind: 'unassigned', checkpointId: 'c', activityId: 'h' },
    ]);
    // Not when they did not change, or the event does not say where to look.
    for (const other of [
      { ...update, changedFields: ['title'] },
      { ...update, activityId: undefined },
    ]) {
      expect(notificationAudiences('checkpoint.updated', other)).toEqual([
        assignees('c'),
      ]);
    }
  });

  it.each([
    ['readiness_check', 'checkId'],
    ['decision', 'decisionId'],
  ] as const)(
    'also looks for the previous owner when a %s changes hands',
    (record, key) => {
      const update = {
        [key]: 'r',
        changedFields: ['ownerUserId'],
        activityId: 'h',
      };
      const owner = { kind: 'owner', record, id: 'r' };

      expect(notificationAudiences(`${record}.updated`, update)).toEqual([
        owner,
        { kind: 'former_owner', record, id: 'r', activityId: 'h' },
      ]);
      expect(
        notificationAudiences(`${record}.updated`, {
          ...update,
          changedFields: ['title'],
        }),
      ).toEqual([owner]);
      // Only an update hands a record on.
      expect(notificationAudiences(`${record}.created`, update)).toEqual([
        owner,
      ]);
    },
  );

  it.each(['added', 'removed'])(
    'tells the waiting checkpoint’s assignees when a dependency is %s',
    (verb) => {
      expect(
        notificationAudiences(`dependency.${verb}`, {
          fromCheckpointId: 'a',
          toCheckpointId: 'b',
        }),
      ).toEqual([assignees('b')]);
    },
  );

  it('tells the owner of a check or a decision, also of one now deleted', () => {
    expect(
      notificationAudiences('readiness_check.failed', { checkId: 'k' }),
    ).toEqual([{ kind: 'owner', record: 'readiness_check', id: 'k' }]);
    expect(
      notificationAudiences('decision.deleted', { decisionId: 'd' }),
    ).toEqual([{ kind: 'owner', record: 'decision', id: 'd', deleted: true }]);
  });

  it('tells nobody about other records or a payload without an id', () => {
    for (const type of [
      'initiative.updated',
      'workstream.created',
      'organization.created',
    ]) {
      expect(notificationAudiences(type, { initiativeId: 'i' })).toEqual([]);
    }
    expect(notificationAudiences('checkpoint.completed', {})).toEqual([]);
    expect(notificationAudiences('readiness_check.passed', {})).toEqual([]);
  });
});
