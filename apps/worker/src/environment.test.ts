import { describe, expect, it } from 'vitest';

import { loadWorkerConfiguration } from './environment.js';

const requiredEnvironment = {
  DATABASE_URL: 'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid',
  REDIS_URL: 'redis://localhost:6379',
  RELAY_DATABASE_URL:
    'postgresql://relaygrid_relay:relaygrid_relay@localhost:5432/relaygrid',
};

describe('loadWorkerConfiguration', () => {
  it('uses safe defaults for the health server', () => {
    expect(loadWorkerConfiguration(requiredEnvironment)).toMatchObject({
      HEALTH_HOST: '0.0.0.0',
      HEALTH_PORT: 4001,
      LOG_LEVEL: 'info',
      NODE_ENV: 'development',
    });
  });

  it('rejects malformed datastore URLs', () => {
    expect(() =>
      loadWorkerConfiguration({
        ...requiredEnvironment,
        REDIS_URL: 'not-a-url',
      }),
    ).toThrow('REDIS_URL');
  });
});
