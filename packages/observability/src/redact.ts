/**
 * What must not reach a log: query strings, which carry sign-in tokens and
 * whatever a caller typed, and the values of a database statement, which carry
 * email addresses and names. `createLogger` applies this to every line.
 *
 * An error is described from a list of what is safe to say about it, so that
 * whatever else a library hangs on one is left out: request bodies, parameters,
 * the bytes of a request.
 */

/** Removes each `?...` up to the next space. */
export function withoutQueryStrings(text: string): string {
  return text.replace(/\?\S+/g, '');
}

/** Said about any error, beside its class, message, and stack. */
const errorFields = [
  'code',
  'status',
  'statusCode',
  'responseCode',
  'oneMessage',
];
/** And about one from the database. None of these quotes a value. */
const databaseFields = [
  'severity',
  'schema',
  'table',
  'column',
  'constraint',
  'routine',
  // The statement, with `$1` where each value went.
  'query',
];

export interface LoggedError {
  type: string;
  message: string;
  stack: string;
  cause?: LoggedError;
  aggregateErrors?: LoggedError[];
  [field: string]: unknown;
}

type Thrown = Error & Record<string, unknown>;

/** A failed statement (drizzle) or an answer from PostgreSQL (`pg`). */
function isDatabaseError(error: Thrown): boolean {
  return (
    ('query' in error && 'params' in error) ||
    ('severity' in error && 'code' in error)
  );
}

function messageOf(error: Thrown): string {
  // Drizzle's message is the statement and then every value.
  if ('params' in error) return 'Database query failed';

  // PostgreSQL's class 22, "data exception", quotes what it could not take.
  if (isDatabaseError(error) && String(error['code']).startsWith('22')) {
    return 'The database could not take a value';
  }

  // A parser quotes what it could not read.
  if (error.name === 'SyntaxError') return 'Invalid syntax';

  return withoutQueryStrings(String(error.message));
}

/** The "at ..." lines: a stack begins with the message, values and all. */
function framesOf(error: Error): string[] {
  const stack = error.stack ?? '';
  const at = stack.indexOf(error.message);

  // Without the message in it, there is no telling where it ends.
  return at < 0
    ? []
    : stack
        .slice(at + error.message.length)
        .split('\n')
        .filter((line) => /^\s+at /.test(line));
}

/** Better Auth's router keeps what caused an error in its `body`. */
const causeOf = (error: Thrown): unknown =>
  error.cause ?? (error['body'] as { cause?: unknown } | undefined)?.cause;

/**
 * What may be logged about a thrown value. A string keeps its text, less any
 * query string.
 */
export function describeError(
  value: unknown,
  above = new Set<unknown>(),
): LoggedError {
  if (typeof value !== 'object' || value === null) {
    const message = withoutQueryStrings(String(value));

    return { type: typeof value, message, stack: message };
  }

  const error = value as Thrown;
  const message = messageOf(error);
  const fields = isDatabaseError(error)
    ? [...errorFields, ...databaseFields]
    : errorFields;
  const code = typeof error['code'] === 'string' ? ` [${error['code']}]` : '';
  const described: LoggedError = {
    type: error.constructor?.name ?? 'Object',
    message,
    // Node puts the code in the first line; `pg` and others do not.
    stack: [`${error.name}${code}: ${message}`, ...framesOf(error)]
      .map(withoutQueryStrings)
      .join('\n'),
  };

  for (const name of fields) {
    const field = error[name];

    if (typeof field === 'string') described[name] = withoutQueryStrings(field);
    if (typeof field === 'number' || typeof field === 'boolean') {
      described[name] = field;
    }
  }

  // An error can be its own cause.
  above.add(value);
  const cause = causeOf(error);

  if (cause !== undefined && !above.has(cause)) {
    described.cause = describeError(cause, above);
  }

  if (Array.isArray(error['errors'])) {
    described.aggregateErrors = error['errors']
      .filter((inner) => !above.has(inner))
      .map((inner) => describeError(inner, above));
  }

  above.delete(value);

  return described;
}

/** The same as text, for what writes to the console: each stack, in turn. */
export function errorText(value: unknown): string {
  const lines = (error: LoggedError): string[] => [
    error.stack,
    ...(error.cause ? ['caused by:', ...lines(error.cause)] : []),
    ...(error.aggregateErrors ?? []).flatMap(lines),
  ];

  return lines(describeError(value)).join('\n');
}
