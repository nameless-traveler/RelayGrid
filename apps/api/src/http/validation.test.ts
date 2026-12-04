import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ApiError } from './errors.js';
import { fieldIssuesFromZod, parseRequest } from './validation.js';

const schema = z.object({
  title: z.string().trim().min(3).max(10),
  count: z.number().int().optional(),
  nested: z.object({ flag: z.boolean() }).optional(),
});

function failureOf(value: unknown): ApiError {
  try {
    parseRequest(schema, value);
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }

    throw error;
  }

  throw new Error('Expected the request to be rejected.');
}

describe('parseRequest', () => {
  it('returns the parsed value, applying the schema transforms', () => {
    expect(parseRequest(schema, { title: '  Launch  ' })).toEqual({
      title: 'Launch',
    });
  });

  it('throws validation_failed with a 400 and the invalid fields', () => {
    const error = failureOf({ title: 'x', count: 1.5 });

    expect(error.statusCode).toBe(400);
    expect(error.code).toBe('validation_failed');
    expect(error.fields).toEqual([
      { path: 'title', code: 'too_small' },
      { path: 'count', code: 'invalid_type' },
    ]);
  });

  it('uses dotted paths for nested fields', () => {
    expect(
      failureOf({ title: 'Launch', nested: { flag: 'yes' } }).fields,
    ).toEqual([{ path: 'nested.flag', code: 'invalid_type' }]);
  });

  it('reports a body that is not an object at the root path', () => {
    expect(failureOf('just a string').fields).toEqual([
      { path: '$', code: 'invalid_type' },
    ]);
  });

  it('never repeats the rejected value in the error', () => {
    const error = failureOf({ title: 'secret-value-that-is-too-long' });

    expect(JSON.stringify([error.message, error.fields])).not.toContain(
      'secret-value',
    );
  });

  it('lets the caller choose the message', () => {
    try {
      parseRequest(schema, {}, 'The initiative is not valid.');
    } catch (error) {
      expect((error as ApiError).message).toBe('The initiative is not valid.');

      return;
    }

    throw new Error('Expected the request to be rejected.');
  });
});

describe('fieldIssuesFromZod', () => {
  it('reports a refinement as plain invalid and lists each problem once', () => {
    const result = z
      .object({
        slug: z
          .string()
          .refine(() => false)
          .refine(() => false),
      })
      .safeParse({ slug: 'x' });

    expect(result.success).toBe(false);
    expect(fieldIssuesFromZod((result as { error: z.ZodError }).error)).toEqual(
      [{ path: 'slug', code: 'invalid' }],
    );
  });
});
