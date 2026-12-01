import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it } from 'vitest';

import { createWorkerHealthServer } from './server.js';

describe('worker health routes', () => {
  const servers = new Set<ReturnType<typeof createWorkerHealthServer>>();

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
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
});
