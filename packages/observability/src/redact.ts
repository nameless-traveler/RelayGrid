/**
 * What must not reach a log: query strings, which carry sign-in tokens and
 * whatever a caller typed, and the values of a database statement, which carry
 * email addresses and names. `createLogger` applies this to every line.
 */

/** Removes each `?...` up to the next space. */
export function withoutQueryStrings(text: string): string {
  return text.replace(/\?\S+/g, '');
}

/** What a PostgreSQL error says about itself without quoting any value. */
const safeDatabaseFields = [
  'code',
  'severity',
  'schema',
  'table',
  'column',
  'constraint',
  'routine',
  // The statement, with `$1` where each value went.
  'query',
];

type Fields = Record<string, unknown>;

/** A failed statement (drizzle) or an answer from PostgreSQL (`pg`). */
function isDatabaseError(error: Error): boolean {
  return (
    ('query' in error && 'params' in error) ||
    ('severity' in error && 'code' in error)
  );
}

function databaseMessage(error: Error & Fields): string {
  // Drizzle's message is the statement and then every value.
  if ('params' in error) return 'Database query failed';

  // Class 22, "data exception", quotes the value it could not take.
  return String(error['code']).startsWith('22')
    ? 'The database could not take a value'
    : error.message;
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

/**
 * A copy of a value that is safe to log: errors, and what they hold, without
 * query strings or database values. Anything else is returned as it is.
 */
export function withoutSecrets(value: unknown, seen = new Set()): unknown {
  if (typeof value === 'string') return withoutQueryStrings(value);
  if (Array.isArray(value)) {
    return value.map((item) => withoutSecrets(item, seen));
  }
  if (!(value instanceof Error)) return value;
  // An error that is its own cause, say.
  if (seen.has(value)) return undefined;
  seen.add(value);

  const error = value as Error & Fields;
  const database = isDatabaseError(error);
  const message = database
    ? databaseMessage(error)
    : withoutQueryStrings(error.message);
  // Of the same class, so that the log still names it.
  const copy = Object.create(Object.getPrototypeOf(error) as object) as Fields;

  for (const [name, field] of Object.entries(error)) {
    if (database && !safeDatabaseFields.includes(name)) continue;
    copy[name] = withoutSecrets(field, seen);
  }

  // Not all of these are enumerable, so the loop can miss them.
  const set = (name: string, field: unknown) =>
    Object.defineProperty(copy, name, {
      value: field,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  set('name', error.name);
  set('message', message);
  // Node puts the code in the first line, and a cause is logged as its stack
  // only: without it "connection refused" would be lost.
  const code = typeof error['code'] === 'string' ? ` [${error['code']}]` : '';
  set(
    'stack',
    [`${error.name}${code}: ${message}`, ...framesOf(error)]
      .map(withoutQueryStrings)
      .join('\n'),
  );
  if (error.cause !== undefined) {
    set('cause', withoutSecrets(error.cause, seen));
  }
  if (Array.isArray(error['errors'])) {
    set('errors', withoutSecrets(error['errors'], seen));
  }

  return copy;
}
