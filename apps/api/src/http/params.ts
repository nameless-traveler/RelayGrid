import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import { notFound } from './errors.js';

const uuid = z.uuid();

/**
 * A path parameter that must be a record's id. A value that is not an id
 * cannot name a record, so it is a 404 with the given message, never a
 * database error.
 */
export function readIdParam(
  request: FastifyRequest,
  name: string,
  message: string,
): string {
  const parsed = uuid.safeParse(
    (request.params as Record<string, unknown>)[name],
  );

  if (!parsed.success) {
    throw notFound(message);
  }

  return parsed.data;
}
