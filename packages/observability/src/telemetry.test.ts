import { inspect } from 'node:util';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { createLogger } from './index.js';
import { reportCrashes, startTelemetry } from './telemetry.js';

/** Stands in for Sentry and for the trace collector: keeps what it is sent. */
const received: { path: string; body: string }[] = [];
const collector = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    received.push({
      path: request.url!,
      body: Buffer.concat(chunks).toString(),
    });
    response.end('{}');
  });
});
let origin: string;

beforeAll(async () => {
  await new Promise<void>((resolve) =>
    collector.listen(0, '127.0.0.1', resolve),
  );
  origin = `http://127.0.0.1:${(collector.address() as AddressInfo).port}`;
});
afterAll(() => {
  collector.close();
});
beforeEach(() => {
  received.length = 0;
});

const settings = () => ({
  NODE_ENV: 'test',
  SENTRY_DSN: `${origin.replace('//', '//key@')}/1`,
});

/** The event inside the one envelope that was sent. */
function sentEvent() {
  expect(received.map(({ path }) => path.split('?')[0])).toEqual([
    '/api/1/envelope/',
  ]);

  return JSON.parse(received[0]!.body.split('\n')[2]!) as {
    tags: Record<string, string>;
    exception: {
      values: {
        type: string;
        value?: string;
        stacktrace: { frames: { function?: string; filename?: string }[] };
      }[];
    };
  };
}

describe('startTelemetry', () => {
  it('does nothing when nothing is configured', async () => {
    const telemetry = startTelemetry('api', {});

    telemetry.report(new Error('x'));
    telemetry.startSpan('GET /').end({ status: 500, failed: true });
    await telemetry.flush();

    expect(telemetry.enabled).toBe(false);
    expect(received).toEqual([]);
  });

  it('sends the kind and place of an error, and none of its message', async () => {
    const telemetry = startTelemetry('api', settings());
    // What a database error looks like, with a line that poses as code.
    const error = Object.assign(
      new Error(
        'Failed query: insert\nparams: ada@example.com\n    at Secret Berth (/plans/acme.ts:1:1)',
      ),
      { cause: { code: '23505', detail: 'Key (email)=(ada@example.com)' } },
    );

    telemetry.report(error, {
      correlationId: '0f8fad5b-d9cb-469f-a165-70867728950e',
      method: 'POST',
      route: '/v1/orgs/:orgSlug/members',
    });
    await telemetry.flush();

    const event = sentEvent();
    expect(received[0]!.body).not.toMatch(/ada@|Secret|acme|Failed query/);
    expect(event.tags).toEqual({
      service: 'api',
      correlationId: '0f8fad5b-d9cb-469f-a165-70867728950e',
      method: 'POST',
      route: '/v1/orgs/:orgSlug/members',
      code: '23505',
    });
    const [value] = event.exception.values;
    expect(value!.type).toBe('Error');
    expect(value!.value).toBeUndefined();
    expect(
      value!.stacktrace.frames.some((frame) =>
        frame.filename?.endsWith('telemetry.test.ts'),
      ),
    ).toBe(true);
    expect(Object.keys(event)).not.toContain('server_name');
    expect(
      value!.stacktrace.frames.filter((frame) =>
        frame.filename?.startsWith('/'),
      ),
    ).toEqual([]);
  });

  it.each([
    ['a thrown string', 'ada@example.com', 'NonError'],
    [
      'an error with a name that is not a word',
      Object.assign(new Error('m'), { name: 'ada@example.com' }),
      'Error',
    ],
    [
      'an error whose message was changed after the fact',
      Object.assign(new Error('first'), { message: 'ada@example.com' }),
      'Error',
    ],
  ])('sends nothing personal for %s', async (_, error, type) => {
    const telemetry = startTelemetry('worker', settings());

    telemetry.report(error);
    await telemetry.flush();

    expect(received[0]!.body).not.toContain('ada@');
    expect(sentEvent().exception.values[0]!.type).toBe(type);
  });

  it('sends a repeating error once, and drops an id that is not one of ours', async () => {
    const telemetry = startTelemetry('api', settings());
    const error = new Error('down');

    telemetry.report(error, { correlationId: 'ada.lovelace' });
    telemetry.report(error);
    await telemetry.flush();

    expect(sentEvent().tags).toEqual({ service: 'api' });
  });

  it('sends the same error again when it comes from another route', async () => {
    const telemetry = startTelemetry('api', settings());
    const error = new Error('down');

    telemetry.report(error, { route: '/a' });
    telemetry.report(error, { route: '/b' });
    await telemetry.flush();

    expect(received).toHaveLength(2);
  });

  it('does not wait long for a collector that never answers', async () => {
    const silent = createServer(() => undefined);
    await new Promise<void>((resolve) =>
      silent.listen(0, '127.0.0.1', resolve),
    );
    const { port } = silent.address() as AddressInfo;
    // The exporter reads its address from the environment itself.
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', `http://127.0.0.1:${port}`);
    const late = startTelemetry('api', {
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}`,
    });
    vi.unstubAllEnvs();

    late.startSpan('GET /').end();
    const began = Date.now();
    await late.flush();

    expect(Date.now() - began).toBeLessThan(4000);
    silent.closeAllConnections();
    silent.close();
  });

  it('reports what is logged as an error, and nothing below that', async () => {
    const telemetry = startTelemetry('worker', settings());
    const logger = createLogger({ service: 'worker', telemetry });

    logger.warn(new Error('only a warning'));
    logger.error('no error object');
    logger
      .child({ correlationId: '0f8fad5b-d9cb-469f-a165-70867728950e' })
      .error({ err: new Error('ada@example.com'), eventType: 'a.b' }, 'x');
    await telemetry.flush();

    expect(received[0]!.body).not.toContain('ada@');
    expect(sentEvent().tags).toEqual({
      service: 'worker',
      correlationId: '0f8fad5b-d9cb-469f-a165-70867728950e',
      eventType: 'a.b',
    });
  });

  it('exports spans with only what they were given', async () => {
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', origin);
    const telemetry = startTelemetry('api', {
      OTEL_EXPORTER_OTLP_ENDPOINT: origin,
    });

    telemetry
      .startSpan('GET /v1/me', { 'http.route': '/v1/me' })
      .end({ status: 500, failed: true });
    await telemetry.flush();
    vi.unstubAllEnvs();

    expect(received.map(({ path }) => path)).toEqual(['/v1/traces']);
    expect(received[0]!.body).toContain('relaygrid-api');
    expect(received[0]!.body).toContain('GET /v1/me');
    expect(received[0]!.body).not.toContain('host.name');
  });

  it.each([
    [{ SENTRY_DSN: 'sentry.io/1' }, /SENTRY_DSN/],
    [{ SENTRY_DSN: 'https://sentry.io/1' }, /missing its key/],
    [{ SENTRY_DSN: 'https://key@sentry.io' }, /key or project/],
    [{ OTEL_EXPORTER_OTLP_ENDPOINT: 'localhost:4318' }, /OTEL_EXPORTER/],
  ])('refuses %j at start', (env, message) => {
    expect(() => startTelemetry('api', env)).toThrow(message);
  });
});

describe('reportCrashes', () => {
  it('reports what nothing caught and exits with 1', async () => {
    const telemetry = startTelemetry('api', settings());
    const exit = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const before = process.listeners('uncaughtException');

    reportCrashes(telemetry, exit);
    const [added] = process
      .listeners('uncaughtException')
      .filter((listener) => !before.includes(listener));
    const failed = Object.assign(new Error('boom\nparams: ada@example.com'), {
      query: 'select $1',
      params: ['ada@example.com'],
    });
    added!(failed, 'uncaughtException');
    process.off('uncaughtException', added!);

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect(received).toHaveLength(1);
    // Printed without the values of the statement.
    expect(inspect(log.mock.calls)).not.toContain('ada@example.com');
    log.mockRestore();
  });

  it('prints a crash without its values when nothing is configured', async () => {
    const exit = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const before = process.listeners('uncaughtException');

    reportCrashes(startTelemetry('api', {}), exit);
    const [added] = process
      .listeners('uncaughtException')
      .filter((listener) => !before.includes(listener));
    added?.(
      Object.assign(new Error('boom\nparams: ada@example.com'), {
        query: 'select $1',
        params: ['ada@example.com'],
      }),
      'uncaughtException',
    );
    if (added) process.off('uncaughtException', added);

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect(inspect(log.mock.calls)).not.toContain('ada@example.com');
    log.mockRestore();
  });
});
