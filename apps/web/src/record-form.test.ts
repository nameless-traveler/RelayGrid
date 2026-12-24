import { describe, expect, it } from 'vitest';

import { checkRecord, recordOutcome } from './record-form';

const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const stored = { title: 'Login', ownerUserId: me, dueDate: '2026-02-01' };
const json = (status: number, fields: unknown) =>
  new Response(
    JSON.stringify({
      error: {
        code: 'validation_failed',
        message: 'x',
        correlationId: 'y',
        fields,
      },
    }),
    { status },
  );

describe('checkRecord', () => {
  it('sends only what a new record filled in', () => {
    expect(
      checkRecord('check', undefined, {
        title: 'Login',
        ownerUserId: '',
        dueDate: '',
      }),
    ).toEqual({ kind: 'send', body: { title: 'Login' } });
    expect(checkRecord('decision', undefined, stored)).toEqual({
      kind: 'send',
      body: stored,
    });
  });

  it('sends only what differs, clearing with null', () => {
    expect(
      checkRecord('decision', stored, {
        title: 'Login',
        ownerUserId: '',
        dueDate: '',
      }),
    ).toEqual({ kind: 'send', body: { ownerUserId: null, dueDate: null } });
    expect(
      checkRecord('check', stored, { ...stored, title: ' Login ' }),
    ).toEqual({ kind: 'nothing' });
  });

  it.each([undefined, stored])('explains a blank title (%#)', (initial) => {
    expect(
      checkRecord('check', initial, {
        title: ' ',
        ownerUserId: initial?.ownerUserId ?? '',
        dueDate: initial?.dueDate ?? '',
      }),
    ).toEqual({ kind: 'problems', problems: { title: 'Enter a title.' } });
  });
});

describe('recordOutcome', () => {
  it('puts each field the API refuses next to its input', async () => {
    expect(
      await recordOutcome(
        json(400, [
          { path: 'title', code: 'too_big', message: '' },
          { path: 'ownerUserId', code: 'not_active_member', message: '' },
          { path: 'dueDate', code: 'invalid', message: '' },
        ]),
        201,
      ),
    ).toEqual({
      kind: 'fields',
      problems: {
        title: 'Use 120 characters or fewer.',
        ownerUserId: 'Choose a current member of the organization.',
        dueDate: 'Check the date and try again.',
      },
    });
  });

  it('reads the rest by status', async () => {
    expect(await recordOutcome(json(400, []), 200)).toEqual({
      kind: 'failed',
      failure: 'unavailable',
    });
    expect(
      await recordOutcome(new Response(null, { status: 201 }), 201),
    ).toEqual({ kind: 'saved' });
    expect(
      await recordOutcome(new Response(null, { status: 403 }), 200),
    ).toEqual({ kind: 'failed', failure: 'not_allowed' });
    expect(
      await recordOutcome(new Response(null, { status: 401 }), 200),
    ).toEqual({ kind: 'signed_out' });
  });
});
