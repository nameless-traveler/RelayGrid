import { describe, expect, it } from 'vitest';

import {
  checkInitiative,
  failureText,
  fieldProblemsFromIssues,
  outcomeFromResponse,
  type InitiativeFields,
} from './create-initiative';

const fields = (more: Partial<InitiativeFields> = {}): InitiativeFields => ({
  name: 'Dock upgrade',
  status: 'planned',
  startDate: '',
  dueDate: '',
  ...more,
});

describe('fieldProblemsFromIssues', () => {
  it('chooses each text from its code, never from the server’s words', () => {
    expect(
      fieldProblemsFromIssues([
        { path: 'name', code: 'too_big' },
        { path: 'startDate', code: 'invalid_format' },
        { path: 'dueDate', code: 'before_start_date' },
      ]),
    ).toEqual({
      name: 'Use 120 characters or fewer.',
      startDate: 'Enter a date from 2000-01-01 to 2100-12-31.',
      dueDate: 'The due date cannot be before the start date.',
    });
  });

  it('says what is wrong with a name in each way it can be', () => {
    const text = (code: string) =>
      fieldProblemsFromIssues([{ path: 'name', code }]).name;

    expect(text('too_small')).toBe('Enter a name for the initiative.');
    expect(text('invalid_type')).toBe('Enter a name for the initiative.');
    expect(text('invalid')).toBe(
      'Use one line of text, without control characters.',
    );
  });

  it('gives an unknown code a general text for its own field', () => {
    expect(
      fieldProblemsFromIssues([
        { path: 'name', code: 'strange' },
        { path: 'startDate', code: 'strange' },
        { path: 'dueDate', code: 'strange' },
      ]),
    ).toEqual({
      name: 'Check the name and try again.',
      startDate: 'Check the date and try again.',
      dueDate: 'Check the date and try again.',
    });
  });

  it('lets the first issue of a field decide, and ignores a path that has no input', () => {
    expect(
      fieldProblemsFromIssues([
        { path: 'status', code: 'invalid_value' },
        { path: 'ownerUserId', code: 'not_active_member' },
        { path: 'name', code: 'too_small' },
        { path: 'name', code: 'too_big' },
      ]),
    ).toEqual({ name: 'Enter a name for the initiative.' });
  });
});

describe('checkInitiative', () => {
  it('returns the value the API will accept: the name trimmed, the status, and only the dates that are set', () => {
    expect(checkInitiative(fields({ name: '  Dock upgrade  ' }))).toEqual({
      value: { name: 'Dock upgrade', status: 'planned' },
    });
    expect(
      checkInitiative(
        fields({
          status: 'active',
          startDate: '2026-01-05',
          dueDate: '2026-02-01',
        }),
      ),
    ).toEqual({
      value: {
        name: 'Dock upgrade',
        status: 'active',
        startDate: '2026-01-05',
        dueDate: '2026-02-01',
      },
    });
    expect(checkInitiative(fields({ dueDate: '2026-02-01' }))).toEqual({
      value: {
        name: 'Dock upgrade',
        status: 'planned',
        dueDate: '2026-02-01',
      },
    });
  });

  it('accepts a due date on the start date', () => {
    expect(
      'value' in
        checkInitiative(
          fields({ startDate: '2026-01-05', dueDate: '2026-01-05' }),
        ),
    ).toBe(true);
  });

  it('refuses a blank, an over-long, and a control-character name, each at the name', () => {
    const name = (value: string) => {
      const checked = checkInitiative(fields({ name: value }));

      return 'problems' in checked ? checked.problems : undefined;
    };

    expect(name('   ')).toEqual({ name: 'Enter a name for the initiative.' });
    expect(name('x'.repeat(121))).toEqual({
      name: 'Use 120 characters or fewer.',
    });
    expect(name('a\u0000b')).toEqual({
      name: 'Use one line of text, without control characters.',
    });
    expect(name('a\nb')).toEqual({
      name: 'Use one line of text, without control characters.',
    });
  });

  it('refuses a date that is not a date or is out of range, at its own field', () => {
    const problems = (more: Partial<InitiativeFields>) => {
      const checked = checkInitiative(fields(more));

      return 'problems' in checked ? checked.problems : undefined;
    };
    const range = 'Enter a date from 2000-01-01 to 2100-12-31.';

    expect(problems({ startDate: '2026-02-30' })).toEqual({
      startDate: range,
    });
    expect(problems({ dueDate: '1999-12-31' })).toEqual({ dueDate: range });
    expect(problems({ dueDate: '2101-01-01' })).toEqual({ dueDate: range });
    expect(problems({ startDate: '20260-01-01' })).toEqual({
      startDate: range,
    });
  });

  it('refuses a due date before the start date, at the due date', () => {
    expect(
      checkInitiative(
        fields({ startDate: '2026-02-01', dueDate: '2026-01-31' }),
      ),
    ).toEqual({
      problems: { dueDate: 'The due date cannot be before the start date.' },
    });
  });

  it('does not add the order problem on top of a date that is already wrong', () => {
    expect(
      checkInitiative(
        fields({ startDate: '2026-02-30', dueDate: '2026-01-01' }),
      ),
    ).toEqual({
      problems: { startDate: 'Enter a date from 2000-01-01 to 2100-12-31.' },
    });
  });

  it('reports each field on its own, and a status that is not a status as a refusal with nothing to show', () => {
    expect(
      checkInitiative(
        fields({ name: '', startDate: '2026-02-01', dueDate: '2026-01-01' }),
      ),
    ).toEqual({
      problems: {
        name: 'Enter a name for the initiative.',
        dueDate: 'The due date cannot be before the start date.',
      },
    });
    expect(checkInitiative(fields({ status: 'weird' }))).toEqual({
      problems: {},
    });
  });
});

describe('outcomeFromResponse', () => {
  const reply = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status });
  const error = (
    code: string,
    fieldList?: Array<{ path: string; code: string }>,
  ) => ({
    error: {
      code,
      message: 'SERVER WORDS',
      correlationId: 'c1',
      fields: fieldList,
    },
  });

  it('knows a created initiative and an ended session', async () => {
    expect(await outcomeFromResponse(reply(201, {}))).toEqual({
      kind: 'created',
    });
    expect(await outcomeFromResponse(reply(401))).toEqual({
      kind: 'signed_out',
    });
  });

  it('names a refused role, a lost organization, and a rate limit', async () => {
    expect(await outcomeFromResponse(reply(403))).toEqual({
      kind: 'failed',
      failure: 'not_allowed',
    });
    expect(await outcomeFromResponse(reply(404))).toEqual({
      kind: 'failed',
      failure: 'not_found',
    });
    expect(await outcomeFromResponse(reply(429))).toEqual({
      kind: 'failed',
      failure: 'too_many_requests',
    });
  });

  it('puts the API’s field codes next to their fields', async () => {
    expect(
      await outcomeFromResponse(
        reply(
          400,
          error('validation_failed', [
            { path: 'name', code: 'too_small' },
            { path: 'dueDate', code: 'before_start_date' },
          ]),
        ),
      ),
    ).toEqual({
      kind: 'fields',
      problems: {
        name: 'Enter a name for the initiative.',
        dueDate: 'The due date cannot be before the start date.',
      },
    });
  });

  it('is a general failure when a 400 has nothing the form can show, or is not an error body', async () => {
    const unavailable = { kind: 'failed', failure: 'unavailable' };

    expect(
      await outcomeFromResponse(
        reply(
          400,
          error('validation_failed', [{ path: '$', code: 'invalid' }]),
        ),
      ),
    ).toEqual(unavailable);
    expect(await outcomeFromResponse(reply(400, error('not_allowed')))).toEqual(
      unavailable,
    );
    expect(await outcomeFromResponse(reply(400, 'nope'))).toEqual(unavailable);
    expect(
      await outcomeFromResponse(new Response('<html>', { status: 400 })),
    ).toEqual(unavailable);
    expect(await outcomeFromResponse(reply(500))).toEqual(unavailable);
  });

  it('never uses the words the server sent', async () => {
    const outcome = await outcomeFromResponse(
      reply(400, error('validation_failed', [{ path: 'name', code: 'weird' }])),
    );

    expect(JSON.stringify(outcome)).not.toContain('SERVER WORDS');
  });
});

describe('failureText', () => {
  it('has words for every failure', () => {
    expect(
      (
        [
          'too_many_requests',
          'not_allowed',
          'not_found',
          'unavailable',
        ] as const
      ).map(failureText),
    ).toEqual([
      'Too many attempts. Wait a minute, then try again.',
      'Only owners and operators can create initiatives.',
      'This organization is not available to you.',
      'We could not create the initiative. Check your connection and try again.',
    ]);
  });
});
