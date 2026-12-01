import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it } from 'vitest';

import { createApiServer } from './server.js';

describe('API health routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  it('returns live and ready states without disclosing configuration', async () => {
    const server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
    });
    servers.add(server);

    const live = await server.inject({
      headers: { 'x-request-id': 'ci-api-health' },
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
    expect(live.json()).toEqual({ service: 'api', status: 'ok' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ service: 'api', status: 'ready' });
    expect(generatedId.statusCode).toBe(200);
  });
});
