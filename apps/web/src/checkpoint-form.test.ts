import { describe, expect, it } from 'vitest';

import {
  checkCheckpointChanges,
  checkNewCheckpoint,
  checkpointOutcome,
  checkpointValuesOf,
  emptyCheckpoint,
} from './checkpoint-form';

const eve = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';
const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const stored = { title: 'Berth', dueDate: '', assigneeUserIds: [eve] };

describe('checkNewCheckpoint', () => {
  it('sends the title, and the date and assignees only when given', () => {
    expect(
      checkNewCheckpoint({ ...emptyCheckpoint, title: ' Berth ' }),
    ).toEqual({ kind: 'create', body: { title: 'Berth' } });
    expect(checkNewCheckpoint({ ...stored, dueDate: '2027-03-01' })).toEqual({
      kind: 'create',
      body: { title: 'Berth', dueDate: '2027-03-01', assigneeUserIds: [eve] },
    });
  });

  it('explains a blank title, a date out of range, and too many assignees', () => {
    const many = Array.from(
      { length: 26 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );

    expect(
      checkNewCheckpoint({
        title: ' ',
        dueDate: '1800-01-01',
        assigneeUserIds: many,
      }),
    ).toEqual({
      kind: 'problems',
      problems: {
        title: 'Enter a title for the checkpoint.',
        dueDate: 'Check the date and try again.',
        assigneeUserIds: 'Choose 25 members or fewer.',
      },
    });
  });
});

describe('checkCheckpointChanges', () => {
  it('has nothing to send when nothing differs, whatever the order', () => {
    const two = { ...stored, assigneeUserIds: [eve, me] };

    expect(
      checkCheckpointChanges(two, {
        ...two,
        title: 'Berth ',
        assigneeUserIds: [me, eve],
      }),
    ).toEqual({ kind: 'nothing' });
  });

  it('sends only what differs, and clears a date with null', () => {
    expect(
      checkCheckpointChanges(
        { ...stored, dueDate: '2027-03-01' },
        { ...stored, assigneeUserIds: [] },
      ),
    ).toMatchObject({
      kind: 'change',
      body: { dueDate: null, assigneeUserIds: [] },
    });
    expect(
      checkCheckpointChanges(stored, { ...stored, title: ' Quay ' }),
    ).toMatchObject({ body: { title: 'Quay' }, next: { title: 'Quay' } });
  });

  it('explains a title made blank', () => {
    expect(
      checkCheckpointChanges(stored, { ...stored, title: '' }),
    ).toMatchObject({ kind: 'problems' });
  });
});

describe('checkpointValuesOf', () => {
  it('holds no due date as an empty input', () => {
    expect(
      checkpointValuesOf({
        title: 'Berth',
        dueDate: null,
        assigneeUserIds: [eve],
      } as never),
    ).toEqual(stored);
  });
});

describe('checkpointOutcome', () => {
  const answer = (status: number, body: unknown = {}) =>
    checkpointOutcome(new Response(JSON.stringify(body), { status }), 201);
  const unavailable = { kind: 'failed', failure: 'unavailable' };

  it('reads each answer', async () => {
    expect(await answer(201)).toEqual({ kind: 'saved' });
    expect(await answer(401)).toEqual({ kind: 'signed_out' });
    expect(await answer(403)).toEqual({
      kind: 'failed',
      failure: 'not_allowed',
    });
    expect(await answer(500)).toEqual(unavailable);
    expect(await answer(400)).toEqual(unavailable);
  });

  it('puts the field the API names next to its input', async () => {
    expect(
      await answer(400, {
        error: {
          code: 'validation_failed',
          message: 'x',
          correlationId: 'c',
          fields: [{ path: 'assigneeUserIds', code: 'not_active_member' }],
        },
      }),
    ).toEqual({
      kind: 'fields',
      problems: {
        assigneeUserIds: 'Choose current members of the organization.',
      },
    });
  });
});
