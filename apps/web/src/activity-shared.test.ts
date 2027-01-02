import type { ActivityEventResponse } from '@relaygrid/contracts';
import { describe, expect, it } from 'vitest';

import { activityHref, activitySentence } from './activity-shared';

const event = (
  type: string,
  rest: Partial<ActivityEventResponse> = {},
): ActivityEventResponse => ({
  id: 'e1',
  type,
  subjectType: type.split('.')[0]!,
  subjectId: 's1',
  subjectName: 'Sound check',
  actorUserId: 'u1',
  payload: {},
  createdAt: '2027-01-02T09:00:00.000Z',
  ...rest,
});

const read = (given: ActivityEventResponse) => {
  const { before, record, after } = activitySentence(given);

  return [before, record, after].filter(Boolean).join('|');
};

describe('activitySentence', () => {
  it.each([
    ['checkpoint.created', {}, 'created the checkpoint|Sound check'],
    ['checkpoint.completed', {}, 'completed the checkpoint|Sound check'],
    [
      'checkpoint.updated',
      { changes: { dueDate: {}, assigneeUserIds: {} } },
      'changed the due date and assignees of the checkpoint|Sound check',
    ],
    [
      'readiness_check.failed',
      {},
      'marked the readiness check|Sound check| as failed',
    ],
    ['decision.decided', {}, 'decided the decision|Sound check'],
    ['member.joined', { role: 'operator' }, 'joined as an operator'],
    [
      'member.role_changed',
      { from: 'viewer', to: 'contributor' },
      'changed the role of|Sound check| from viewer to contributor',
    ],
    ['invitation.created', { role: 'viewer' }, 'invited someone as a viewer'],
    [
      'dependency.added',
      { fromTitle: 'Rig', toTitle: 'Sound' },
      'made “Rig” block “Sound”',
    ],
    [
      'attachment.refused',
      {},
      'had the file|Sound check| refused by the virus check',
    ],
    // A type added later still reads as a sentence.
    ['checkpoint.archived', {}, 'changed the checkpoint|Sound check'],
  ])('reads %s', (type, payload, expected) => {
    expect(read(event(type, { payload }))).toBe(expected);
  });

  it('keeps the name a deleted record had', () => {
    expect(
      read(
        event('decision.deleted', {
          subjectName: null,
          payload: { title: 'Which venue' },
        }),
      ),
    ).toBe('deleted the decision|Which venue');
    expect(read(event('workstream.updated', { subjectName: null }))).toBe(
      'changed the details of a workstream',
    );
  });
});

describe('activityHref', () => {
  it('links initiatives and checkpoints that still exist, and nothing else', () => {
    expect(activityHref('acme', event('checkpoint.started'))).toBe(
      '/orgs/acme/checkpoints/s1',
    );
    expect(activityHref('acme', event('initiative.created'))).toBe(
      '/orgs/acme/initiatives/s1',
    );
    expect(activityHref('acme', event('decision.decided'))).toBeNull();
    expect(
      activityHref('acme', event('checkpoint.updated', { subjectName: null })),
    ).toBeNull();
  });
});
