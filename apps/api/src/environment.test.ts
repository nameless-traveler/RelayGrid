import { describe, expect, it } from 'vitest';

import { loadApiConfiguration } from './environment.js';

const requiredEnvironment = {
  AUTH_BASE_URL: 'http://localhost:3000',
  AUTH_SECRET: 'safe-development-secret-with-at-least-32-characters',
  DATABASE_URL: 'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid',
  REDIS_URL: 'redis://localhost:6379',
  S3_ACCESS_KEY_ID: 'relaygrid',
  S3_BUCKET: 'relaygrid-uploads',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'us-east-1',
  S3_SECRET_ACCESS_KEY: 'relaygrid-local-password',
};

describe('loadApiConfiguration', () => {
  it('uses safe defaults for optional runtime settings', () => {
    expect(loadApiConfiguration(requiredEnvironment)).toMatchObject({
      HOST: '0.0.0.0',
      LOG_LEVEL: 'info',
      NODE_ENV: 'development',
      PORT: 4000,
    });
  });

  it('rejects missing or malformed required settings without leaking secrets', () => {
    const secretValue = 'short-secret';

    expect(() =>
      loadApiConfiguration({
        ...requiredEnvironment,
        AUTH_SECRET: secretValue,
        DATABASE_URL: 'not-a-url',
      }),
    ).toThrow('AUTH_SECRET');

    try {
      loadApiConfiguration({
        ...requiredEnvironment,
        AUTH_SECRET: secretValue,
        DATABASE_URL: 'not-a-url',
      });
    } catch (error) {
      expect((error as Error).message).toContain('DATABASE_URL');
      expect((error as Error).message).not.toContain(secretValue);
    }
  });
});
