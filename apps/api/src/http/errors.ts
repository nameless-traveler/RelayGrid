/** One invalid field of a request, for forms to show next to the input. */
export interface FieldIssue {
  /** Dotted path into the request body or query, or `$` for the whole value. */
  readonly path: string;
  /** A stable, machine-readable reason such as `too_small` or `invalid_format`. */
  readonly code: string;
}

/** The body of every error response from `/v1` routes (ADR 0007). */
export interface ErrorBody {
  readonly error: {
    /** Stable and machine-readable; clients branch on this, never on `message`. */
    readonly code: string;
    /** For people. Safe to show; never contains another tenant's data. */
    readonly message: string;
    /** The request's correlation id, also sent as `x-request-id`. */
    readonly correlationId: string;
    /** Present for `validation_failed`: which fields are invalid and why. */
    readonly fields?: readonly FieldIssue[];
  };
}

/**
 * An error the API means to send to the client. Throw it from a route, guard,
 * or use case; the error handler turns it into the standard body.
 */
export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly fields?: readonly FieldIssue[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function unauthenticated(): ApiError {
  return new ApiError(401, 'unauthenticated', 'Authentication is required.');
}

export function forbidden(): ApiError {
  return new ApiError(
    403,
    'forbidden',
    'Your role does not allow this action.',
  );
}

export function notFound(message = 'Not found.'): ApiError {
  return new ApiError(404, 'not_found', message);
}

/** A request that is well formed but clashes with current state, e.g. a taken slug. */
export function conflict(code: string, message: string): ApiError {
  return new ApiError(409, code, message);
}

export function validationFailed(
  fields: readonly FieldIssue[],
  message = 'The request is not valid.',
): ApiError {
  return new ApiError(400, 'validation_failed', message, fields);
}
