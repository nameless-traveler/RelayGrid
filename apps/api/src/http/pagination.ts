import { z } from 'zod';

import { validationFailed } from './errors.js';
import { parseRequest } from './validation.js';

/**
 * Cursor (keyset) pagination, as decided in ADR 0007.
 *
 * A list endpoint takes `?limit=&cursor=` and answers `{ items, nextCursor }`.
 * To use it:
 *
 *   1. `const { limit, after } = parsePage(request.query, ['string', 'string'])`
 *   2. Ask the repository for `limit + 1` rows ordered by a total order (the
 *      sort columns plus `id`), starting after `after` when it is set.
 *   3. `return buildPage(rows, limit, (row) => [row.name, row.email])`
 */

export const defaultPageSize = 25;
export const maxPageSize = 100;

/** The part of a row's sort key that a cursor remembers. */
export type CursorKey = readonly (string | number)[];
export type CursorKind = 'string' | 'number';

type KeyOf<Shape extends readonly CursorKind[]> = {
  readonly [Index in keyof Shape]: Shape[Index] extends 'string'
    ? string
    : number;
};

export interface Page<Item> {
  readonly items: readonly Item[];
  /** Pass it back as `?cursor=` for the next page; null on the last page. */
  readonly nextCursor: string | null;
}

const maxCursorLength = 512;

const pageQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(maxPageSize)
    .default(defaultPageSize),
  cursor: z.string().min(1).max(maxCursorLength).optional(),
});

/** Packs a sort key into an opaque string. */
export function encodeCursor(key: CursorKey): string {
  return Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
}

/**
 * Unpacks a cursor and checks it has the expected shape. A cursor comes from
 * the client, so anything else is rejected as `validation_failed` on the
 * field `cursor`. It is never trusted to pick an organization.
 */
export function decodeCursor<const Shape extends readonly CursorKind[]>(
  cursor: string,
  shape: Shape,
): KeyOf<Shape> {
  let value: unknown;

  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }

  if (
    !Array.isArray(value) ||
    value.length !== shape.length ||
    !shape.every((kind, index) => typeof value[index] === kind)
  ) {
    throw invalidCursor();
  }

  return value as unknown as KeyOf<Shape>;
}

function invalidCursor() {
  return validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
}

/**
 * Reads `limit` and `cursor` from a query string. `after` is the decoded key
 * of the last row the client saw, or null for the first page.
 */
export function parsePage<const Shape extends readonly CursorKind[]>(
  query: unknown,
  shape: Shape,
): { limit: number; after: KeyOf<Shape> | null } {
  const { limit, cursor } = parseRequest(pageQuery, query);

  return { limit, after: cursor ? decodeCursor(cursor, shape) : null };
}

/**
 * Turns the rows read with `limit + 1` into a page: the extra row only
 * tells us another page exists, and the cursor points at the last row shown.
 */
export function buildPage<Item>(
  rows: readonly Item[],
  limit: number,
  keyOf: (item: Item) => CursorKey,
): Page<Item> {
  if (rows.length <= limit) {
    return { items: rows, nextCursor: null };
  }

  const items = rows.slice(0, limit);

  return { items, nextCursor: encodeCursor(keyOf(items[limit - 1]!)) };
}
