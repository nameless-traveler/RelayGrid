import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiRewrites } from './gateway';
import { config, proxy } from './proxy';

function run(headers: Record<string, string> = {}) {
  const response = proxy(
    new NextRequest('http://localhost:3000/orgs', { headers }),
  );

  return {
    policy: response.headers.get('content-security-policy'),
    // What Next.js hands to the page render: the proxy's request headers.
    forPage: response.headers.get(
      'x-middleware-request-content-security-policy',
    ),
  };
}

function nonceOf(policy: string | null) {
  return /'nonce-([^']+)'/.exec(policy ?? '')?.[1];
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('proxy', () => {
  it('refuses a server action, which the app has none of', () => {
    // Next.js would log the header's value, whatever a caller put there.
    const response = proxy(
      new NextRequest('http://localhost:3000/sign-in', {
        method: 'POST',
        headers: { 'next-action': 'typed by carol@example.com' },
      }),
    );

    expect(response.status).toBe(404);
  });

  it('sets the policy on the response and passes the same one to the page render', () => {
    const { policy, forPage } = run();

    expect(policy).toContain("script-src 'self' 'nonce-");
    expect(forPage).toBe(policy);
  });

  it('uses a new nonce for every request', () => {
    expect(nonceOf(run().policy)).not.toBe(nonceOf(run().policy));
  });

  it('replaces a policy sent by the client', () => {
    const { policy, forPage } = run({
      'content-security-policy': "script-src 'unsafe-inline'",
    });

    expect(policy).not.toContain('unsafe-inline');
    expect(forPage).toBe(policy);
  });

  it('allows eval only while developing', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(run().policy).toContain("'unsafe-eval'");

    vi.stubEnv('NODE_ENV', 'production');
    expect(run().policy).not.toContain("'unsafe-eval'");
  });
});

describe('proxy matcher', () => {
  const [matcher] = config.matcher;
  const runsFor = (path: string) => new RegExp(`^${matcher}$`).test(path);

  it.each([
    '/',
    '/sign-in',
    '/orgs',
    '/orgs/acme',
    '/no-such-page',
    // Paths that merely start like an excluded one still serve a page (a 404
    // at least), so they need the policy.
    '/api',
    '/api/x',
    '/api/authentication',
    '/v1x',
    '/health',
    '/health/x',
    '/health/liveness',
    // There is no such file, so this is the 404 page too.
    '/favicon.ico',
    '/favicon.icons',
    '/_next/staticx',
  ])('runs for %s, which serves a page', (path) => {
    expect(runsFor(path)).toBe(true);
  });

  it.each([
    '/api/auth',
    '/api/auth/sign-out',
    '/v1',
    '/v1/me',
    '/health/live',
    '/health/ready',
    '/_next/static/chunks/app.js',
    '/_next/image',
  ])('does not run for %s, which is not a page', (path) => {
    expect(runsFor(path)).toBe(false);
  });

  it('leaves out every path the web app forwards to the API', () => {
    for (const { source } of apiRewrites('http://127.0.0.1:4000')) {
      expect(runsFor(source.replace('/:path*', '/anything'))).toBe(false);
    }
  });

  it('does not skip prefetches, whose headers a client can set on a page request', () => {
    expect(JSON.stringify(config)).not.toContain('missing');
  });
});
