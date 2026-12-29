import { describe, expect, it } from 'vitest';

import { loadApiConfiguration } from './environment.js';

const requiredEnvironment = {
  AUTH_BASE_URL: 'http://localhost:4000',
  AUTH_SECRET: 'safe-development-secret-with-at-least-32-characters',
  DATABASE_URL: 'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid',
  MAIL_FROM: 'Relaygrid <no-reply@relaygrid.local>',
  REDIS_URL: 'redis://localhost:6379',
  S3_ACCESS_KEY_ID: 'relaygrid',
  S3_BUCKET: 'relaygrid-uploads',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'us-east-1',
  S3_SECRET_ACCESS_KEY: 'relaygrid-local-password',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  WEB_BASE_URL: 'http://localhost:3000',
};

describe('loadApiConfiguration', () => {
  it('uses safe defaults for optional runtime settings', () => {
    expect(loadApiConfiguration(requiredEnvironment)).toMatchObject({
      HOST: '0.0.0.0',
      LOG_LEVEL: 'info',
      NODE_ENV: 'development',
      PORT: 4000,
      SMTP_PORT: 1025,
    });
  });

  it('scans no uploads unless a scanner address is set', () => {
    for (const CLAMAV_ADDRESS of [undefined, '']) {
      expect(
        loadApiConfiguration({ ...requiredEnvironment, CLAMAV_ADDRESS })
          .CLAMAV_ADDRESS,
      ).toBeUndefined();
    }
  });

  it.each([
    ['localhost:3310', 'localhost', 3310],
    ['[::1]:3310', '::1', 3310],
  ])('reads the scanner address %s', (CLAMAV_ADDRESS, host, port) => {
    expect(
      loadApiConfiguration({ ...requiredEnvironment, CLAMAV_ADDRESS })
        .CLAMAV_ADDRESS,
    ).toEqual({ host, port });
  });

  it.each(['localhost', 'tcp://localhost:3310', 'localhost:0', 'a b:1'])(
    'refuses the scanner address %s',
    (CLAMAV_ADDRESS) => {
      expect(() =>
        loadApiConfiguration({ ...requiredEnvironment, CLAMAV_ADDRESS }),
      ).toThrow('CLAMAV_ADDRESS');
    },
  );

  it('does not start in production without a scanner', () => {
    const production = {
      ...requiredEnvironment,
      NODE_ENV: 'production',
      CLIENT_IP_HEADER: 'x-forwarded-for',
    };

    for (const CLAMAV_ADDRESS of [undefined, '']) {
      expect(() =>
        loadApiConfiguration({ ...production, CLAMAV_ADDRESS }),
      ).toThrow('CLAMAV_ADDRESS: is required in production');
    }

    expect(() =>
      loadApiConfiguration({
        ...production,
        CLAMAV_ADDRESS: 'clamav:3310',
      }),
    ).not.toThrow();
  });

  it('does not start in production without the client address header', () => {
    const production = {
      ...requiredEnvironment,
      NODE_ENV: 'production',
      CLAMAV_ADDRESS: 'clamav:3310',
    };

    for (const CLIENT_IP_HEADER of [undefined, '']) {
      expect(() =>
        loadApiConfiguration({ ...production, CLIENT_IP_HEADER }),
      ).toThrow('CLIENT_IP_HEADER: is required in production');
    }

    expect(
      loadApiConfiguration({
        ...production,
        CLIENT_IP_HEADER: 'X-Forwarded-For',
      }).CLIENT_IP_HEADER,
    ).toBe('x-forwarded-for');
  });

  it('refuses a header name that is not one, and half a mail login', () => {
    expect(() =>
      loadApiConfiguration({
        ...requiredEnvironment,
        CLIENT_IP_HEADER: 'x forwarded: for',
      }),
    ).toThrow('CLIENT_IP_HEADER');
    expect(() =>
      loadApiConfiguration({ ...requiredEnvironment, SMTP_USER: 'u' }),
    ).toThrow('SMTP_PASSWORD');
  });

  it.each(['MAIL_FROM', 'SMTP_HOST', 'SMTP_PORT', 'WEB_BASE_URL'])(
    'requires %s',
    (name) => {
      const environment: Record<string, string | undefined> = {
        ...requiredEnvironment,
      };
      delete environment[name];

      expect(() => loadApiConfiguration(environment)).toThrow(name);
    },
  );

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
