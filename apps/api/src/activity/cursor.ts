import { z } from 'zod';

import { validationFailed } from '../http/errors.js';

/** Events are never newer than now, and the cursor must stay a number that SQL can add safely. */
const latestCursorMicros = Date.parse('2101-01-01T00:00:00Z') * 1000;
const uuid = z.uuid();

/**
 * The `[createdAtMicros, id]` of a cursor over activity events. The key comes
 * from the client: a time that is not whole microseconds in a sane range, or
 * an id that is not a uuid, must be a 400 here and never a database error.
 */
export function readEventKey(
  after: readonly (string | number)[] | null,
): readonly [createdAtMicros: number, id: string] | null {
  if (!after) {
    return null;
  }

  const [micros, id] = after;

  if (
    typeof micros !== 'number' ||
    typeof id !== 'string' ||
    !Number.isInteger(micros) ||
    micros < 0 ||
    micros > latestCursorMicros ||
    !uuid.safeParse(id).success
  ) {
    throw validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
  }

  return [micros, id];
}
