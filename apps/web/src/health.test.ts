import { describe, expect, it } from 'vitest';

import * as live from './app/health/live/route';
import * as ready from './app/health/ready/route';
import { healthResponse } from './health';

describe('healthResponse', () => {
  it('answers 200 with the service name and status', async () => {
    const response = healthResponse();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ service: 'web', status: 'ok' });
  });
});

describe.each([
  ['/health/live', live],
  ['/health/ready', ready],
])('%s route', (_path, route) => {
  it('serves the health response and is never cached at build time', async () => {
    expect(route.dynamic).toBe('force-dynamic');

    const response = route.GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ service: 'web', status: 'ok' });
  });
});
