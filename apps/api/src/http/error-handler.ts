import type { FastifyReply, FastifyRequest } from 'fastify';

import type { ApiFastifyInstance } from '../types.js';

import { ApiError, type ErrorBody, type FieldIssue } from './errors.js';

function body(
  request: FastifyRequest,
  code: string,
  message: string,
  fields?: FieldIssue[],
): ErrorBody {
  return {
    error: {
      code,
      message,
      correlationId: request.id,
      ...(fields ? { fields } : {}),
    },
  };
}

/** The route's template, for the log and the error report. */
const where = (request: FastifyRequest) => ({
  method: request.method,
  route: request.routeOptions.url,
});

function clientStatusOf(error: unknown): number | null {
  if (error && typeof error === 'object' && 'statusCode' in error) {
    const { statusCode } = error;

    if (
      typeof statusCode === 'number' &&
      statusCode >= 400 &&
      statusCode < 500
    ) {
      return statusCode;
    }
  }

  return null;
}

/**
 * Errors Fastify raises itself (bad JSON, a body that is too large, and so
 * on). Their messages are not sent: they can describe the parser's internals.
 */
function describeFrameworkError(status: number): {
  code: string;
  message: string;
} {
  switch (status) {
    case 404:
      return { code: 'not_found', message: 'Not found.' };
    case 413:
      return {
        code: 'payload_too_large',
        message: 'The request body is too large.',
      };
    case 429:
      return { code: 'rate_limited', message: 'Too many requests.' };
    case 415:
      return {
        code: 'unsupported_media_type',
        message: 'The content type is not supported.',
      };
    default:
      return {
        code: 'invalid_request',
        message: 'The request could not be understood.',
      };
  }
}

/**
 * Makes every failure answer in the standard error body and tags every
 * response with the correlation id. Unexpected errors are logged in full but
 * reach the client only as a generic `internal_error`.
 */
export function registerErrorHandling(server: ApiFastifyInstance): void {
  server.addHook('onRequest', (request, reply, done) => {
    void reply.header('x-request-id', request.id);
    done();
  });

  server.setNotFoundHandler((request, reply) =>
    reply.code(404).send(body(request, 'not_found', 'Route not found.')),
  );

  server.setErrorHandler(
    (error: unknown, request: FastifyRequest, reply: FastifyReply) => {
      if (error instanceof ApiError) {
        if (error.statusCode >= 500) {
          request.log.error(
            { err: error, ...where(request) },
            'Request failed',
          );
        }

        return reply
          .code(error.statusCode)
          .send(body(request, error.code, error.message, error.fields));
      }

      const status = clientStatusOf(error);

      if (status !== null) {
        const { code, message } = describeFrameworkError(status);

        return reply.code(status).send(body(request, code, message));
      }

      request.log.error({ err: error, ...where(request) }, 'Request failed');

      return reply
        .code(500)
        .send(body(request, 'internal_error', 'Something went wrong.'));
    },
  );
}
