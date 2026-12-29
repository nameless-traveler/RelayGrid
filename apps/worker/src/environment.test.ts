import { describe, expect, it } from 'vitest';

import { loadWorkerConfiguration } from './environment.js';

const requiredEnvironment = {
  DATABASE_URL: 'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid',
  MAIL_FROM: 'Relaygrid <no-reply@relaygrid.local>',
  REDIS_URL: 'redis://localhost:6379',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  WEB_BASE_URL: 'http://localhost:3000',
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

  it('takes a mail login, and refuses half of one', () => {
    expect(
      loadWorkerConfiguration({
        ...requiredEnvironment,
        SMTP_USER: 'u',
        SMTP_PASSWORD: 'p',
      }),
    ).toMatchObject({ SMTP_USER: 'u', SMTP_PASSWORD: 'p' });
    expect(() =>
      loadWorkerConfiguration({
        ...requiredEnvironment,
        SMTP_PASSWORD: 'p',
      }),
    ).toThrow('SMTP_USER');
  });

  it('rejects malformed datastore URLs', () => {
    expect(() =>
      loadWorkerConfiguration({
        ...requiredEnvironment,
        REDIS_URL: 'not-a-url',
      }),
    ).toThrow('REDIS_URL');
  });

  it('wants a web address that a link can be built on', () => {
    expect(() =>
      loadWorkerConfiguration({
        ...requiredEnvironment,
        WEB_BASE_URL: 'localhost:3000',
      }),
    ).toThrow('WEB_BASE_URL');
  });
});
