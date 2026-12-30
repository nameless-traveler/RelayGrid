import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import { createLogger } from './index.js';
import { withoutQueryStrings, withoutSecrets } from './redact.js';

/** As drizzle throws it: the values are in the message and on the error. */
class QueryError extends Error {
  readonly query = 'select * from users where email = $1';
  readonly params = ['ada@example.com'];

  constructor(cause: Error) {
    super(
      'Failed query: select * from users where email = $1\nparams: ada@example.com',
      { cause },
    );
    this.name = 'QueryError';
  }
}

const fromPostgres = (code: string, message: string) =>
  Object.assign(new Error(message), {
    severity: 'ERROR',
    code,
    constraint: 'users_email_unique',
    detail: 'Key (email)=(ada@example.com) already exists.',
    where: "unnamed portal parameter $1 = 'ada@example.com'",
  });

/** Everything that could be read off a value. */
const everything = (value: unknown) => inspect(value, { depth: 10 });

function logged(write: (logger: ReturnType<typeof createLogger>) => void) {
  let lines = '';
  write(
    createLogger({
      service: 'api',
      destination: { write: (line) => void (lines += line) },
    }),
  );

  return lines;
}

describe('withoutQueryStrings', () => {
  it.each([
    ['/verify?token=abc&callbackURL=%2F', '/verify'],
    [
      'Failed to proxy http://api:4000/verify?token=abc, giving up',
      'Failed to proxy http://api:4000/verify giving up',
    ],
    ['Is the server running?', 'Is the server running?'],
    ['did it? Yes.', 'did it? Yes.'],
  ])('reads %j as %j', (text, safe) => {
    expect(withoutQueryStrings(text)).toBe(safe);
  });
});

describe('withoutSecrets', () => {
  it('drops the values of a failed statement and of its cause', () => {
    const cause = fromPostgres('23505', 'duplicate key value violates it');
    const safe = withoutSecrets(new QueryError(cause)) as QueryError;

    expect(everything(safe)).not.toContain('ada@example.com');
    expect(safe).toBeInstanceOf(QueryError);
    expect(safe).toMatchObject({
      message: 'Database query failed',
      query: 'select * from users where email = $1',
      cause: {
        message: 'duplicate key value violates it',
        code: '23505',
        constraint: 'users_email_unique',
      },
    });
    // Where it happened is kept.
    expect(safe.stack).toContain('redact.test.ts');
  });

  it('does not repeat a value that PostgreSQL quotes in its message', () => {
    const safe = withoutSecrets(
      fromPostgres('22P02', 'invalid input syntax for type uuid: "secret"'),
    );

    expect(everything(safe)).not.toContain('secret');
    expect(safe).toMatchObject({ code: '22P02' });
  });

  it('looks inside errors that hold other errors', () => {
    const inner = new QueryError(new Error('down'));
    const outer = new AggregateError([inner], 'all failed');
    const wrapped = new Error('request failed', { cause: outer });

    expect(everything(withoutSecrets(wrapped))).not.toContain(
      'ada@example.com',
    );
  });

  it('takes query strings from every text an error carries', () => {
    const error = Object.assign(new TypeError('Invalid URL /v?token=abc'), {
      input: '/v?token=abc',
    });

    expect(everything(withoutSecrets(error))).not.toContain('token');
  });

  it('copes with an error that is its own cause, and leaves others be', () => {
    const circle: Error = new Error('round');
    circle.cause = circle;

    expect(() => withoutSecrets(circle)).not.toThrow();
    expect(withoutSecrets({ a: 1 })).toEqual({ a: 1 });
    expect(withoutSecrets(undefined)).toBeUndefined();
  });
});

describe('the logger', () => {
  const failure = () => new QueryError(new Error('down'));

  it.each([
    [
      'an error with a message',
      (log) => log.error({ err: failure() }, 'Failed'),
    ],
    ['an error without one', (log) => log.error({ err: failure() })],
    ['a bare error', (log) => log.error(failure())],
    ['a child logger', (log) => log.child({ a: 1 }).error(failure())],
  ] as [string, Parameters<typeof logged>[0]][])(
    'writes no database value for %s',
    (_, write) => {
      const lines = logged(write);

      expect(lines).toContain('Database query failed');
      expect(lines).not.toContain('ada@example.com');
    },
  );

  it('still says why a statement failed', () => {
    // As `pg` reports a server that is not there: a code and no message.
    const refused = Object.assign(new AggregateError([], ''), {
      code: 'ECONNREFUSED',
    });

    const lines = logged((log) =>
      log.error({ err: new QueryError(refused) }, 'Failed'),
    );

    expect(lines).toContain('AggregateError [ECONNREFUSED]');
  });

  it('writes a request as its path, without the query or the Host', () => {
    const lines = logged((log) =>
      log.info(
        {
          req: {
            method: 'GET',
            url: '/verify?token=abc',
            host: 'typed-by-the-caller',
            ip: '127.0.0.1',
          },
        },
        'incoming request',
      ),
    );

    expect(lines).toContain(
      '"req":{"method":"GET","url":"/verify","remoteAddress":"127.0.0.1"}',
    );
    expect(lines).not.toMatch(/token|typed-by-the-caller/);
  });

  it('takes query strings out of the message and what fills it in', () => {
    const lines = logged((log) => {
      log.info('Route GET:/x?token=abc not found');
      log.info('Asked for %s', '/y?token=def');
      log.warn({ a: 1 }, 'Again /z?token=ghi');
    });

    expect(lines).toContain('Route GET:/x not found');
    expect(lines).toContain('Asked for /y');
    expect(lines).toContain('Again /z');
    expect(lines).not.toContain('token');
  });
});
