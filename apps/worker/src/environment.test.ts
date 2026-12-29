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

  const storage = {
    S3_ENDPOINT: 'http://localhost:9000',
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'relaygrid-uploads',
    S3_ACCESS_KEY_ID: 'relaygrid',
    S3_SECRET_ACCESS_KEY: 'relaygrid-local-password',
  };

  it('scans nothing, and needs no storage, without a scanner address', () => {
    expect(
      loadWorkerConfiguration({ ...requiredEnvironment, CLAMAV_ADDRESS: '' })
        .CLAMAV_ADDRESS,
    ).toBeUndefined();
  });

  it('needs the storage as soon as it is to scan', () => {
    const scanning = {
      ...requiredEnvironment,
      CLAMAV_ADDRESS: 'clamav:3310',
    };

    expect(
      loadWorkerConfiguration({ ...scanning, ...storage }).CLAMAV_ADDRESS,
    ).toEqual({ host: 'clamav', port: 3310 });

    for (const name of Object.keys(storage)) {
      expect(() =>
        loadWorkerConfiguration({ ...scanning, ...storage, [name]: '' }),
      ).toThrow(`${name}: is required to scan uploads`);
    }
  });

  it('does not start in production without a scanner', () => {
    expect(() =>
      loadWorkerConfiguration({
        ...requiredEnvironment,
        ...storage,
        NODE_ENV: 'production',
      }),
    ).toThrow('CLAMAV_ADDRESS: is required in production');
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
