import { describe, expect, it } from 'vitest';

import { notificationAudiences } from './notifications.js';

const assignees = (checkpointId: string) => ({
  kind: 'assignees',
  checkpointId,
});

describe('notificationAudiences', () => {
  it.each(['created', 'updated', 'started', 'reopened', 'cancelled'])(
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
