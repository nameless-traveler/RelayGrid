import { describe, expect, it } from 'vitest';

import { contentSecurityPolicy, createNonce } from './csp';

function directives(policy: string): Record<string, string> {
  return Object.fromEntries(
    policy.split('; ').map((directive) => {
      const [name = '', ...values] = directive.split(' ');
      return [name, values.join(' ')];
    }),
  );
}

describe('contentSecurityPolicy', () => {
  const policy = contentSecurityPolicy({ nonce: 'abc123', development: false });

  it('runs scripts only with the request nonce, and never inline without one', () => {
    expect(directives(policy)['script-src']).toBe(
      "'self' 'nonce-abc123' 'strict-dynamic'",
    );
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain('unsafe-eval');
  });

  it('keeps everything else on the web origin and closes the usual gaps', () => {
    expect(directives(policy)).toMatchObject({
      'default-src': "'self'",
      'style-src': "'self'",
      'img-src': "'self' data:",
      'font-src': "'self'",
      'connect-src': "'self'",
      'object-src': "'none'",
      'base-uri': "'self'",
      'form-action': "'self'",
      'frame-ancestors': "'none'",
    });
  });

  it('lets the browser send files to the storage origin, and nothing else from the setting', () => {
    const connect = (storageOrigin: string) =>
      directives(
        contentSecurityPolicy({
          nonce: 'abc123',
          development: false,
          storageOrigin,
        }),
      )['connect-src'];

    expect(connect('https://files.example.com')).toBe(
      "'self' https://files.example.com",
    );
    expect(connect('http://localhost:9000/bucket; script-src *')).toBe(
      "'self' http://localhost:9000",
    );
    expect(connect('')).toBe("'self'");
  });

  it('relaxes eval and inline styles in development only, and never inline scripts', () => {
    const development = directives(
      contentSecurityPolicy({ nonce: 'abc123', development: true }),
    );

    expect(development['script-src']).toBe(
      "'self' 'nonce-abc123' 'strict-dynamic' 'unsafe-eval'",
    );
    expect(development['style-src']).toBe("'self' 'unsafe-inline'");
    expect(directives(policy)['style-src']).toBe("'self'");
    expect(policy).not.toContain("'unsafe-eval'");
  });
});

describe('createNonce', () => {
  it('is 128 random bits in base64, new every time', () => {
    const nonces = Array.from({ length: 50 }, createNonce);

    expect(new Set(nonces).size).toBe(50);
    expect(
      nonces.every((nonce) => Buffer.from(nonce, 'base64').length === 16),
    ).toBe(true);
  });
});
