import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import { createLogger } from './index.js';
import { describeError, errorText, withoutQueryStrings } from './redact.js';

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

describe('describeError', () => {
  it('drops the values of a failed statement and of its cause', () => {
    const cause = fromPostgres('23505', 'duplicate key value violates it');
    const safe = describeError(new QueryError(cause));

    expect(everything(safe)).not.toContain('ada@example.com');
    expect(safe).toMatchObject({
      type: 'QueryError',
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
    const safe = describeError(
      fromPostgres('22P02', 'invalid input syntax for type uuid: "secret"'),
    );

    expect(everything(safe)).not.toContain('secret');
    expect(safe).toMatchObject({ code: '22P02' });
  });

  it('looks inside errors that hold other errors', () => {
    const inner = new QueryError(new Error('down'));
    const outer = new AggregateError([inner], 'all failed');
    const wrapped = new Error('request failed', { cause: outer });

    expect(describeError(wrapped)).toMatchObject({
      cause: { aggregateErrors: [{ message: 'Database query failed' }] },
    });
    expect(errorText(wrapped)).toContain('Database query failed');
    expect(errorText(wrapped)).not.toContain('ada@example.com');
  });

  it('takes query strings from every text it keeps', () => {
    const error = Object.assign(new TypeError('Invalid URL /v?token=abc'), {
      code: '/v?token=abc',
      input: '/v?token=abc',
    });

    expect(everything(describeError(error))).not.toContain('token');
  });

  it('copes with an error that is its own cause, and with what is no error', () => {
    const circle: Error = new Error('round');
    circle.cause = circle;

    expect(describeError(circle).cause).toBeUndefined();
    expect(describeError('GET /x?token=abc')).toMatchObject({
      message: 'GET /x',
    });
    expect(describeError({ params: ['ada@example.com'] })).not.toHaveProperty(
      'params',
    );
    expect(describeError(undefined)).toMatchObject({ type: 'undefined' });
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

  it('writes nothing a library hangs on an error, but what caused it', () => {
    // As Better Auth and its router report failures.
    const error = Object.assign(new Error('Failed'), {
      body: { cause: new QueryError(new Error('down')) },
      details: { state: 'typed by carol@example.com' },
      rawPacket: Buffer.from('GET /?token=abc'),
    });

    const lines = logged((log) => log.error({ err: error }, 'Failed'));

    expect(lines).toContain('Database query failed');
    expect(lines).not.toMatch(/ada@|carol|rawPacket|token/);
  });

  it('logs a timeout, whose class guards its own fields', () => {
    const lines = logged((log) =>
      log.error({
        err: new DOMException('The operation timed out.', 'TimeoutError'),
      }),
    );

    expect(lines).toContain('"type":"DOMException"');
    expect(lines).toContain('TimeoutError');
    expect(lines).toContain('The operation timed out.');
  });

  it('keeps a cause that was set after the error was made', () => {
    const error = new Error('outer');
    error.cause = new Error('the real reason');

    expect(logged((log) => log.error({ err: error }, 'Failed'))).toContain(
      'the real reason',
    );
  });

  it('does not repeat what a syntax error quotes', () => {
    let error: unknown;
    try {
      JSON.parse('carol@example.com');
    } catch (caught) {
      error = caught;
    }

    const lines = logged((log) => log.error({ err: error }, 'Failed'));

    expect(lines).toContain('SyntaxError');
    expect(lines).not.toContain('carol');
  });

  it('takes the same care with an error under another key', () => {
    const lines = logged((log) =>
      log.error(
        { error: new QueryError(new Error('down')), at: '/x?token=abc' },
        'Failed',
      ),
    );

    expect(lines).toContain('Database query failed');
    expect(lines).not.toMatch(/ada@|token/);
  });

  it('writes a request by its route, keeping the ids that are UUIDs', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const lines = logged((log) =>
      log.info(
        {
          req: {
            method: 'GET',
            url: `/v1/orgs/typed-slug/things/${id}/typed-id?token=abc`,
            routeOptions: {
              url: '/v1/orgs/:orgSlug/things/:thingId/:partId',
            },
            params: { orgSlug: 'typed-slug', thingId: id, partId: 'typed-id' },
            host: 'typed-by-the-caller',
            ip: '127.0.0.1',
          },
        },
        'incoming request',
      ),
    );

    expect(lines).toContain(
      `"req":{"method":"GET","url":"/v1/orgs/:orgSlug/things/${id}/:partId","remoteAddress":"127.0.0.1"}`,
    );
    expect(lines).not.toMatch(/typed|token/);
  });

  it('writes a request that matched no route as unmatched, never its path', () => {
    const lines = logged((log) =>
      log.info({
        req: {
          method: 'GET',
          url: 'http://carol:secret@host.test/typed?a=b',
          params: { '*': 'typed' },
        },
      }),
    );

    expect(lines).toContain('"url":"unmatched"');
    expect(lines).not.toMatch(/carol|secret|typed|host\.test/);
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
