import { afterEach, describe, expect, it, vi } from 'vitest';

import nextConfig from '../next.config';

import { apiRewrites, securityHeaders, unloggedRequests } from './gateway';

describe('apiRewrites', () => {
  it('forwards the auth and v1 paths to the API, keeping the rest of the path', () => {
    expect(apiRewrites('http://localhost:4000')).toEqual([
      {
        source: '/api/auth/:path*',
        destination: 'http://localhost:4000/api/auth/:path*',
      },
      { source: '/v1/:path*', destination: 'http://localhost:4000/v1/:path*' },
    ]);
  });

  it('does not double the slash when the URL ends with one', () => {
    expect(
      apiRewrites('http://api.internal:4000/').map(
        (rewrite) => rewrite.destination,
      ),
    ).toEqual([
      'http://api.internal:4000/api/auth/:path*',
      'http://api.internal:4000/v1/:path*',
    ]);
  });
});

describe('securityHeaders', () => {
  const headers = Object.fromEntries(
    securityHeaders().map(({ key, value }) => [key, value]),
  );

  it('stops content-type sniffing and limits the referrer', () => {
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
  });

  it('turns off powerful browser features the app does not use', () => {
    expect(headers['Permissions-Policy']).toBe(
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );
  });

  it('forbids framing with the legacy header and leaves the policy to the proxy', () => {
    expect(headers['X-Frame-Options']).toBe('DENY');
    // A second Content-Security-Policy here would intersect with the proxy's.
    expect(headers['Content-Security-Policy']).toBeUndefined();
  });
});

describe('next.config.ts wiring', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('adds the security headers to every path', async () => {
    expect(await nextConfig.headers?.()).toEqual([
      { source: '/:path*', headers: securityHeaders() },
    ]);
  });

  it('forwards the API paths to API_INTERNAL_URL', async () => {
    vi.stubEnv('API_INTERNAL_URL', 'http://api.internal:4000');

    expect(await nextConfig.rewrites?.()).toEqual(
      apiRewrites('http://api.internal:4000'),
    );
  });

  it('fails the build, naming the variable, when API_INTERNAL_URL is missing', async () => {
    vi.stubEnv('API_INTERNAL_URL', '');

    await expect(nextConfig.rewrites?.()).rejects.toThrow('API_INTERNAL_URL');
  });
});

describe('the image endpoint', () => {
  it('takes no address at all, as the app has no images to resize', () => {
    // Next.js would log what a caller put in `url`, newlines and all.
    expect(nextConfig.images).toEqual({ localPatterns: [] });
  });
});

describe('addresses the development server does not write out', () => {
  const skipped = (url: string) =>
    unloggedRequests.some((one) => one.test(url));

  it.each([
    '/invitations/accept?token=abc',
    '/api/auth/magic-link/verify?token=abc&callbackURL=%2Forgs',
  ])('skips %s', (url) => {
    expect(skipped(url)).toBe(true);
  });

  it('keeps the rest', () => {
    expect(skipped('/orgs/acme/members')).toBe(false);
  });

  it('is what the app is configured with', () => {
    expect(nextConfig.logging).toEqual({
      incomingRequests: { ignore: unloggedRequests },
    });
  });
});
