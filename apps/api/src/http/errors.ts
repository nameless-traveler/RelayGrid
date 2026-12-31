import type { FieldIssue } from '@relaygrid/contracts';

export type { ErrorBody, FieldIssue } from '@relaygrid/contracts';

/**
 * An error the API means to send to the client. Throw it from a route, guard,
 * or use case; the error handler turns it into the standard body.
 */
export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly fields?: FieldIssue[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function unauthenticated(): ApiError {
  return new ApiError(401, 'unauthenticated', 'Authentication is required.');
}

export function forbidden(
  message = 'Your role does not allow this action.',
): ApiError {
  return new ApiError(403, 'forbidden', message);
}

export function notFound(message = 'Not found.'): ApiError {
  return new ApiError(404, 'not_found', message);
}

/** A request that is well formed but clashes with current state, e.g. a taken slug. */
export function conflict(code: string, message: string): ApiError {
  return new ApiError(409, code, message);
}

/**
 * Someone else changed the record after the caller read it, so nothing was
 * written. `fields` names the values that clash; a delete names none.
 */
export function changedElsewhere(fields: readonly string[]): ApiError {
  return new ApiError(
    409,
    'changed_elsewhere',
    'Someone else changed this since you read it. Nothing was changed.',
    fields.map((path) => ({ path, code: 'changed_elsewhere' })),
  );
}

export function validationFailed(
  fields: FieldIssue[],
  message = 'The request is not valid.',
): ApiError {
  return new ApiError(400, 'validation_failed', message, fields);
}
