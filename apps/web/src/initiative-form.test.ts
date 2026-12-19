import { describe, expect, it } from 'vitest';

import {
  failureText,
  fieldProblemsFromIssues,
  firstProblem,
  hasProblems,
  outcomeFromResponse,
  problemsFromSchemaIssues,
} from './initiative-form';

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
        { path: 'id', code: 'unrecognized_keys' },
        { path: 'name', code: 'too_small' },
        { path: 'name', code: 'too_big' },
      ]),
    ).toEqual({ name: 'Enter a name for the initiative.' });
  });
});

describe('fieldProblemsFromIssues for the owner', () => {
  it('asks for a current member, whatever the code', () => {
    expect(
      fieldProblemsFromIssues([
        { path: 'ownerUserId', code: 'not_active_member' },
      ]),
    ).toEqual({ ownerUserId: 'Choose a current member of the organization.' });
    expect(
      fieldProblemsFromIssues([
        { path: 'ownerUserId', code: 'invalid_format' },
      ]),
    ).toEqual({ ownerUserId: 'Choose a current member of the organization.' });
  });
});

describe('hasProblems and firstProblem', () => {
  it('see a problem only where there is text, and pick the first input in the form’s order', () => {
    expect(hasProblems({})).toBe(false);
    expect(hasProblems({ name: undefined, dueDate: undefined })).toBe(false);
    expect(hasProblems({ dueDate: 'x' })).toBe(true);
    expect(firstProblem({})).toBeUndefined();
    expect(firstProblem({ ownerUserId: 'o', dueDate: 'd' })).toBe('dueDate');
    expect(firstProblem({ dueDate: 'd', startDate: 's' })).toBe('startDate');
    expect(firstProblem({ ownerUserId: 'o', name: 'n', startDate: 's' })).toBe(
      'name',
    );
    expect(firstProblem({ ownerUserId: 'o' })).toBe('ownerUserId');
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
  const unavailable = { kind: 'failed', failure: 'unavailable' };

  it('knows a save by the status the caller expects, and an ended session', async () => {
    expect(await outcomeFromResponse(reply(201, {}), 201)).toEqual({
      kind: 'saved',
    });
    expect(await outcomeFromResponse(reply(200, {}), 200)).toEqual({
      kind: 'saved',
    });
    expect(await outcomeFromResponse(reply(200, {}), 201)).toEqual(unavailable);
    expect(await outcomeFromResponse(reply(201, {}), 200)).toEqual(unavailable);
    expect(await outcomeFromResponse(reply(401), 200)).toEqual({
      kind: 'signed_out',
    });
  });

  it('names a refused role, a lost organization, and a rate limit', async () => {
    expect(await outcomeFromResponse(reply(403), 200)).toEqual({
      kind: 'failed',
      failure: 'not_allowed',
    });
    expect(await outcomeFromResponse(reply(404), 200)).toEqual({
      kind: 'failed',
      failure: 'not_found',
    });
    expect(await outcomeFromResponse(reply(429), 200)).toEqual({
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
            { path: 'ownerUserId', code: 'not_active_member' },
          ]),
        ),
        200,
      ),
    ).toEqual({
      kind: 'fields',
      problems: {
        name: 'Enter a name for the initiative.',
        dueDate: 'The due date cannot be before the start date.',
        ownerUserId: 'Choose a current member of the organization.',
      },
    });
  });

  it('is a general failure when a 400 has nothing the form can show, or is not an error body', async () => {
    expect(
      await outcomeFromResponse(
        reply(
          400,
          error('validation_failed', [{ path: '$', code: 'invalid' }]),
        ),
        200,
      ),
    ).toEqual(unavailable);
    expect(
      await outcomeFromResponse(reply(400, error('not_allowed')), 200),
    ).toEqual(unavailable);
    expect(await outcomeFromResponse(reply(400, 'nope'), 200)).toEqual(
      unavailable,
    );
    expect(
      await outcomeFromResponse(new Response('<html>', { status: 400 }), 200),
    ).toEqual(unavailable);
    expect(await outcomeFromResponse(reply(500), 200)).toEqual(unavailable);
  });

  it('never uses the words the server sent', async () => {
    const outcome = await outcomeFromResponse(
      reply(400, error('validation_failed', [{ path: 'name', code: 'weird' }])),
      200,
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
      'Only owners and operators can make this change.',
      'We could not find this. It may have been removed, or you may no longer be a member.',
      'We could not save this. Check your connection and try again.',
    ]);
  });
});

describe('the subject of a form', () => {
  it('words the name problem for an initiative by default and for a workstream when asked', () => {
    const issues = [{ path: 'name', code: 'too_small' }];

    expect(fieldProblemsFromIssues(issues)).toEqual({
      name: 'Enter a name for the initiative.',
    });
    expect(fieldProblemsFromIssues(issues, 'workstream')).toEqual({
      name: 'Enter a name for the workstream.',
    });
  });

  it('is carried through to what an API answer means', async () => {
    const response = new Response(
      JSON.stringify({
        error: {
          code: 'validation_failed',
          message: 'x',
          correlationId: 'c',
          fields: [{ path: 'name', code: 'too_small' }],
        },
      }),
      { status: 400 },
    );

    expect(await outcomeFromResponse(response, 201, 'workstream')).toEqual({
      kind: 'fields',
      problems: { name: 'Enter a name for the workstream.' },
    });
  });
});

describe('problemsFromSchemaIssues', () => {
  it('joins the path and words a refinement (custom) as invalid', () => {
    expect(
      problemsFromSchemaIssues([
        { path: ['name'], code: 'custom' },
        { path: ['dueDate'], code: 'invalid_format' },
      ]),
    ).toEqual({
      name: 'Use one line of text, without control characters.',
      dueDate: 'Enter a date from 2000-01-01 to 2100-12-31.',
    });
    expect(
      problemsFromSchemaIssues(
        [{ path: ['name'], code: 'too_small' }],
        'workstream',
      ),
    ).toEqual({ name: 'Enter a name for the workstream.' });
  });
});
