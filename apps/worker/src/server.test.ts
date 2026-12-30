import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it } from 'vitest';

import { createWorkerHealthServer } from './server.js';

describe('worker health routes', () => {
  const servers = new Set<ReturnType<typeof createWorkerHealthServer>>();

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  it('logs no query string, no Host, and no id of the caller but a UUID', async () => {
    let log = '';
    const server = createWorkerHealthServer({
      logger: createLogger({
        service: 'worker',
        destination: { write: (line) => void (log += line) },
      }),
    });
    servers.add(server);
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';

    const kept = await server.inject({
      url: '/health/live?token=SECRET',
      headers: { 'x-request-id': uuid, host: 'from-the-caller.test' },
    });
    const replaced = await server.inject({
      url: '/nothing-here?token=SECRET',
      headers: { 'x-request-id': 'carol.at.example-198.51.100.7' },
    });

    expect(kept.headers['x-request-id'] ?? uuid).toBe(uuid);
    expect(replaced.statusCode).toBe(404);
    expect(log).toContain('"url":"/health/live"');
    expect(log).toContain('"url":"unmatched"');
    expect(log).toContain(`"correlationId":"${uuid}"`);
    expect(log).not.toMatch(
      /SECRET|nothing-here|carol|198\.51|from-the-caller/,
    );
  });

  it('returns live and ready states without disclosing configuration', async () => {
    const server = createWorkerHealthServer({
      logger: createLogger({ level: 'silent', service: 'worker' }),
    });
    servers.add(server);

    const live = await server.inject({
      headers: { 'x-request-id': 'ci-worker-health' },
      method: 'GET',
      url: '/health/live',
    });
    const ready = await server.inject({
      headers: { 'x-request-id': 'invalid request id' },
      method: 'GET',
      url: '/health/ready',
    });
    const generatedId = await server.inject({
      method: 'GET',
      url: '/health/live',
    });

    expect(live.statusCode).toBe(200);
    expect(live.json()).toEqual({ service: 'worker', status: 'ok' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ service: 'worker', status: 'ready' });
    expect(generatedId.statusCode).toBe(200);
  });

  it('reports ready when every readiness check passes', async () => {
    const server = createWorkerHealthServer({
      logger: createLogger({ level: 'silent', service: 'worker' }),
      readinessChecks: [{ name: 'postgres', check: () => Promise.resolve() }],
    });
    servers.add(server);

    const ready = await server.inject({ method: 'GET', url: '/health/ready' });

    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ service: 'worker', status: 'ready' });
  });

  it('reports unavailable without leaking the failure when a check fails', async () => {
    const server = createWorkerHealthServer({
      logger: createLogger({ level: 'silent', service: 'worker' }),
      readinessChecks: [
        {
          name: 'postgres',
          check: () =>
            Promise.reject(new Error('password authentication failed')),
        },
      ],
    });
    servers.add(server);

    const ready = await server.inject({ method: 'GET', url: '/health/ready' });
    const live = await server.inject({ method: 'GET', url: '/health/live' });

    expect(ready.statusCode).toBe(503);
    expect(ready.json()).toEqual({ service: 'worker', status: 'unavailable' });
    expect(ready.body).not.toContain('password');
    expect(live.statusCode).toBe(200);
  });
});
