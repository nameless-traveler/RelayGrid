import { organizationSlugSchema } from '@relaygrid/contracts';
import { describe, expect, it } from 'vitest';

import {
  checkOrganization,
  failureText,
  fieldProblemsFromIssues,
  outcomeFromResponse,
  slugFromName,
} from './create-organization';

function apiError(
  status: number,
  code: string,
  fields?: Array<{ path: string; code: string }>,
) {
  return new Response(
    JSON.stringify({
      error: { code, message: 'SERVER WORDS', correlationId: 'c1', fields },
    }),
    { status },
  );
}

describe('slugFromName', () => {
  it.each([
    ['Acme Delivery', 'acme-delivery'],
    ['  Acme   &  Sons, Ltd.  ', 'acme-sons-ltd'],
    ['Café Crème', 'cafe-creme'],
    ['ACME 24/7', 'acme-24-7'],
    ['---', ''],
    ['日本', ''],
    ['', ''],
  ])('suggests for %j: %j', (name, expected) => {
    expect(slugFromName(name)).toBe(expected);
  });

  it('cuts at 63 characters and never ends on a hyphen', () => {
    expect(slugFromName('a'.repeat(80))).toBe('a'.repeat(63));
    expect(slugFromName(`${'a'.repeat(62)} b`)).toBe('a'.repeat(62));
  });

  it('suggests only what the contract accepts, or nothing', () => {
    for (const name of [
      'Acme Delivery',
      'Café 9',
      '!!x!!',
      `${'ab '.repeat(40)}`,
    ]) {
      const slug = slugFromName(name);

      expect(
        slug === '' || organizationSlugSchema.safeParse(slug).success,
      ).toBe(true);
    }
  });
});

describe('fieldProblemsFromIssues', () => {
  it.each([
    ['name', 'too_small', 'Enter a name'],
    ['name', 'invalid_type', 'Enter a name'],
    ['name', 'too_big', '100 characters'],
    ['slug', 'invalid_format', 'lowercase letters'],
    ['slug', 'too_big', '63 characters'],
    ['slug', 'invalid', 'reserved'],
    ['slug', 'slug_taken', 'already in use'],
  ])('%s %s says "%s"', (path, code, words) => {
    expect(fieldProblemsFromIssues([{ path, code }])[path as 'name']).toContain(
      words,
    );
  });

  it('gives an unknown code a general text for its own field', () => {
    expect(fieldProblemsFromIssues([{ path: 'name', code: 'weird' }])).toEqual({
      name: 'Check the name and try again.',
    });
    expect(fieldProblemsFromIssues([{ path: 'slug', code: 'weird' }])).toEqual({
      slug: 'Check the slug and try again.',
    });
  });

  it('ignores a path that has no input and lets the first issue decide', () => {
    expect(
      fieldProblemsFromIssues([
        { path: '$', code: 'invalid_type' },
        { path: 'other', code: 'too_small' },
      ]),
    ).toEqual({});
    expect(
      fieldProblemsFromIssues([
        { path: 'name', code: 'too_small' },
        { path: 'name', code: 'too_big' },
      ]).name,
    ).toContain('Enter a name');
    expect(
      fieldProblemsFromIssues([
        { path: 'slug', code: 'invalid_format' },
        { path: 'slug', code: 'too_big' },
      ]).slug,
    ).toContain('lowercase letters');
  });
});

describe('checkOrganization', () => {
  it('returns the trimmed value the API will accept', () => {
    expect(checkOrganization('  Acme  ', 'acme')).toEqual({
      value: { name: 'Acme', slug: 'acme' },
    });
  });

  it.each([
    ['', 'acme', 'name', 'Enter a name'],
    ['x'.repeat(101), 'acme', 'name', '100 characters'],
    ['Acme', '', 'slug', 'lowercase letters'],
    ['Acme', 'Acme!', 'slug', 'lowercase letters'],
    ['Acme', 'a--b', 'slug', 'lowercase letters'],
    ['Acme', 'a'.repeat(64), 'slug', '63 characters'],
    ['Acme', 'admin', 'slug', 'reserved'],
  ])('refuses %j and %j: %s says "%s"', (name, slug, field, words) => {
    const checked = checkOrganization(name, slug);

    expect(checked).toHaveProperty('problems');
    expect(
      (checked as { problems: Record<string, string> }).problems[field],
    ).toContain(words);
  });

  it('reports each field on its own', () => {
    expect(checkOrganization('', 'acme')).toEqual({
      problems: { name: expect.stringContaining('Enter a name') },
    });
  });
});

describe('outcomeFromResponse', () => {
  it('knows a created organization and an ended session', async () => {
    expect(
      await outcomeFromResponse(new Response('{}', { status: 201 })),
    ).toEqual({ kind: 'created' });
    expect(
      await outcomeFromResponse(new Response('{}', { status: 401 })),
    ).toEqual({ kind: 'signed_out' });
  });

  it('puts a taken slug next to the slug field', async () => {
    const outcome = await outcomeFromResponse(apiError(409, 'slug_taken'));

    expect(outcome).toMatchObject({
      kind: 'fields',
      problems: { slug: expect.stringContaining('already in use') },
    });
  });

  it('puts the API field codes next to their fields', async () => {
    const outcome = await outcomeFromResponse(
      apiError(400, 'validation_failed', [
        { path: 'name', code: 'too_small' },
        { path: 'slug', code: 'invalid' },
      ]),
    );

    expect(outcome).toMatchObject({
      kind: 'fields',
      problems: {
        name: expect.stringContaining('Enter a name'),
        slug: expect.stringContaining('reserved'),
      },
    });
  });

  it.each([
    [
      'too many requests',
      new Response('{}', { status: 429 }),
      'too_many_requests',
    ],
    ['a server error', new Response('oops', { status: 500 }), 'unavailable'],
    [
      'a 400 with no field of ours',
      apiError(400, 'validation_failed', [{ path: '$', code: 'invalid_type' }]),
      'unavailable',
    ],
    [
      'a 400 that is not an error body',
      new Response('not json', { status: 400 }),
      'unavailable',
    ],
    ['another conflict', apiError(409, 'conflict'), 'unavailable'],
  ])(
    'treats %s as a failure the visitor can retry',
    async (_name, response, failure) => {
      expect(await outcomeFromResponse(response)).toEqual({
        kind: 'failed',
        failure,
      });
    },
  );

  it('never uses the words the server sent', async () => {
    const outcome = await outcomeFromResponse(apiError(409, 'slug_taken'));

    expect(JSON.stringify(outcome)).not.toContain('SERVER WORDS');
    expect(failureText('unavailable')).not.toContain('SERVER WORDS');
  });
});
