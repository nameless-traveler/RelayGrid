import { defaultPageSize, maxPageSize } from '@relaygrid/contracts';
import { describe, expect, it } from 'vitest';

import { ApiError } from './errors.js';
import {
  buildPage,
  decodeCursor,
  encodeCursor,
  parsePage,
} from './pagination.js';

function rejection(action: () => unknown): ApiError {
  try {
    action();
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }

    throw error;
  }

  throw new Error('Expected the call to be rejected.');
}

describe('cursors', () => {
  it('round-trips a sort key', () => {
    const cursor = encodeCursor(['Ada Lovelace', 'ada@example.com']);

    expect(decodeCursor(cursor, ['string', 'string'])).toEqual([
      'Ada Lovelace',
      'ada@example.com',
    ]);
  });

  it('round-trips numbers and text with awkward characters', () => {
    const key = ['x"; drop table', 42, 'ünï/çødé=+'] as const;

    expect(
      decodeCursor(encodeCursor(key), ['string', 'number', 'string']),
    ).toEqual(key);
  });

  it('is URL-safe', () => {
    expect(encodeCursor(['a/b+c==', 'é?&'])).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ['text that is not a cursor', '!!!'],
    ['valid base64 of text that is not JSON', 'aGVsbG8'],
    ['JSON that is not a list', Buffer.from('{"a":1}').toString('base64url')],
    ['a list of the wrong length', encodeCursor(['only-one'])],
    ['a list with the wrong types', encodeCursor([1, 'two'])],
    ['a list holding objects', Buffer.from('[{},"x"]').toString('base64url')],
    // PostgreSQL cannot compare against a NUL, so it would answer 500.
    ['a key with a NUL', encodeCursor(['a\u0000b', 'x'])],
  ])('rejects %s', (_label, cursor) => {
    const error = rejection(() => decodeCursor(cursor, ['string', 'string']));

    expect(error.statusCode).toBe(400);
    expect(error.code).toBe('validation_failed');
    expect(error.fields).toEqual([{ path: 'cursor', code: 'invalid_cursor' }]);
  });
});

describe('parsePage', () => {
  it('defaults the limit and starts at the beginning', () => {
    expect(parsePage({}, ['string'])).toEqual({
      limit: defaultPageSize,
      after: null,
    });
  });

  it('reads a limit from its query string form and decodes the cursor', () => {
    expect(
      parsePage({ limit: '10', cursor: encodeCursor(['x']) }, ['string']),
    ).toEqual({ limit: 10, after: ['x'] });
  });

  it('accepts the largest allowed limit', () => {
    expect(parsePage({ limit: String(maxPageSize) }, []).limit).toBe(
      maxPageSize,
    );
  });

  it.each([
    ['zero', { limit: '0' }, 'too_small'],
    ['negative', { limit: '-5' }, 'too_small'],
    ['above the maximum', { limit: String(maxPageSize + 1) }, 'too_big'],
    ['not a whole number', { limit: '2.5' }, 'invalid_type'],
    ['not a number', { limit: 'ten' }, 'invalid_type'],
  ])('rejects a limit that is %s', (_label, query, code) => {
    const error = rejection(() => parsePage(query, ['string']));

    expect(error.fields).toEqual([{ path: 'limit', code }]);
  });

  it('rejects an empty or oversized cursor before decoding it', () => {
    expect(
      rejection(() => parsePage({ cursor: '' }, ['string'])).fields,
    ).toEqual([{ path: 'cursor', code: 'too_small' }]);
    expect(
      rejection(() => parsePage({ cursor: 'a'.repeat(513) }, ['string']))
        .fields,
    ).toEqual([{ path: 'cursor', code: 'too_big' }]);
  });
});

describe('buildPage', () => {
  const rows = ['a', 'b', 'c', 'd'];
  const keyOf = (row: string) => [row];

  it('returns no cursor when everything fit on the page', () => {
    expect(buildPage(rows.slice(0, 3), 3, keyOf)).toEqual({
      items: ['a', 'b', 'c'],
      nextCursor: null,
    });
  });

  it('drops the extra row and points the cursor at the last one shown', () => {
    const page = buildPage(rows, 3, keyOf);

    expect(page.items).toEqual(['a', 'b', 'c']);
    expect(decodeCursor(page.nextCursor!, ['string'])).toEqual(['c']);
  });

  it('handles an empty list', () => {
    expect(buildPage([], 25, keyOf)).toEqual({ items: [], nextCursor: null });
  });
});
