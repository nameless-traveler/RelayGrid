import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApiServer } from '../server.js';

import type { AuthenticatedSession, AuthPort } from './port.js';

const session: AuthenticatedSession = {
  user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
  session: { id: 'session-1', expiresAt: new Date('2030-01-01T00:00:00Z') },
};

function createFakeAuth(overrides: Partial<AuthPort> = {}) {
  return {
    handle: vi.fn<AuthPort['handle']>(() =>
      Promise.resolve(new Response('ok')),
    ),
    getSession: vi.fn<AuthPort['getSession']>(() => Promise.resolve(null)),
    ...overrides,
  } satisfies AuthPort;
}

describe('auth routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(auth?: AuthPort) {
    const server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      ...(auth ? { auth } : {}),
    });
    servers.add(server);

    return server;
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  it('has no auth or protected routes when auth is not configured', async () => {
    const server = createServer();

    const me = await server.inject({ method: 'GET', url: '/v1/me' });
    const signIn = await server.inject({
      method: 'POST',
      url: '/api/auth/sign-in/magic-link',
    });

    expect(me.statusCode).toBe(404);
    expect(signIn.statusCode).toBe(404);
  });

  it('forwards the address the request named, when its Host is one', async () => {
    const auth = createFakeAuth();
    const server = createServer(auth);

    // Better Auth compares an `Origin: null` sign-in with this address.
    await server.inject({
      url: '/api/auth/x',
      headers: { host: 'api.example.test:4000' },
    });

    expect(auth.handle.mock.calls[0]![0].url).toBe(
      'http://api.example.test:4000/api/auth/x',
    );
  });

  it('does not build the address it forwards from a Host that is none', async () => {
    const auth = createFakeAuth();
    const server = createServer(auth);

    // A `Host` that is no address would fail, with the token in the error.
    const response = await server.inject({
      url: '/api/auth/magic-link/verify?token=t',
      headers: { host: 'not a host' },
    });

    expect(response.statusCode).toBe(200);
    expect(auth.handle.mock.calls[0]![0].url).toBe(
      'http://api.internal/api/auth/magic-link/verify?token=t',
    );
  });

  describe('the client address for the sign-in limit', () => {
    async function seen(
      clientIpHeader: string | undefined,
      headers: Record<string, string>,
    ) {
      const auth = createFakeAuth();
      const server = createApiServer({
        logger: createLogger({ level: 'silent', service: 'api' }),
        auth,
        clientIpHeader,
      });
      servers.add(server);
      await server.inject({ method: 'GET', url: '/api/auth/x', headers });

      return auth.handle.mock.calls[0]![0].headers.get('x-relaygrid-client-ip');
    }

    it('is the last value of the configured header', async () => {
      await expect(
        seen('x-forwarded-for', {
          'x-forwarded-for': '1.1.1.1, 2.2.2.2 ,3.3.3.3',
        }),
      ).resolves.toBe('3.3.3.3');
      await expect(
        seen('fly-client-ip', { 'fly-client-ip': '4.4.4.4' }),
      ).resolves.toBe('4.4.4.4');
    });

    it.each([
      ['198.51.100.1:5001', '198.51.100.1'],
      ['[2001:db8::1]:5001', '2001:db8::1'],
      ['[2001:db8::1]', '2001:db8::1'],
      // Without brackets the last group is part of the address, not a port.
      ['2001:db8::1', '2001:db8::1'],
      ['2001:db8::5001', '2001:db8::5001'],
      ['1.1.1.1, 198.51.100.1:5001', '198.51.100.1'],
    ])('drops a port from %s', async (written, address) => {
      await expect(
        seen('x-forwarded-for', { 'x-forwarded-for': written }),
      ).resolves.toBe(address);
    });

    it.each([
      ['no header is configured', undefined],
      ['the configured header is absent', 'fly-client-ip'],
    ])('is never the caller\u2019s own claim when %s', async (_, header) => {
      await expect(
        seen(header, {
          'x-forwarded-for': '1.1.1.1',
          'x-relaygrid-client-ip': '2.2.2.2',
        }),
      ).resolves.toBeNull();
    });
  });

  describe('GET /v1/me', () => {
    it('rejects a request without a session and reveals nothing', async () => {
      const auth = createFakeAuth();
      const server = createServer(auth);

      const response = await server.inject({ method: 'GET', url: '/v1/me' });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: {
          code: 'unauthenticated',
          message: 'Authentication is required.',
          correlationId: expect.any(String),
        },
      });
    });

    it('returns the signed-in user and passes the cookies to the session lookup', async () => {
      const auth = createFakeAuth({
        getSession: vi.fn(() => Promise.resolve(session)),
      });
      const server = createServer(auth);

      const response = await server.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: 'better-auth.session_token=abc' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ user: session.user });
      expect(auth.getSession.mock.calls[0]?.[0].get('cookie')).toBe(
        'better-auth.session_token=abc',
      );
    });

    it('leaves the health endpoints open', async () => {
      const server = createServer(createFakeAuth());

      const live = await server.inject({ method: 'GET', url: '/health/live' });

      expect(live.statusCode).toBe(200);
    });
  });

  describe('/api/auth/*', () => {
    it('forwards a JSON POST to the auth handler unchanged', async () => {
      const auth = createFakeAuth();
      const server = createServer(auth);
      const payload = '{ "email":  "ada@example.com" }';

      const response = await server.inject({
        method: 'POST',
        url: '/api/auth/sign-in/magic-link?x=1',
        headers: { 'content-type': 'application/json', origin: 'http://web' },
        payload,
      });

      expect(response.statusCode).toBe(200);
      const forwarded = auth.handle.mock.calls[0]![0];
      expect(forwarded.method).toBe('POST');
      expect(new URL(forwarded.url).pathname).toBe(
        '/api/auth/sign-in/magic-link',
      );
      expect(new URL(forwarded.url).search).toBe('?x=1');
      expect(forwarded.headers.get('origin')).toBe('http://web');
      await expect(forwarded.text()).resolves.toBe(payload);
    });

    it('forwards a GET without a body', async () => {
      const auth = createFakeAuth();
      const server = createServer(auth);

      await server.inject({ method: 'GET', url: '/api/auth/get-session' });

      const forwarded = auth.handle.mock.calls[0]![0];
      expect(forwarded.method).toBe('GET');
      expect(forwarded.body).toBeNull();
    });

    it('accepts a JSON POST with an empty body', async () => {
      const auth = createFakeAuth();
      const server = createServer(auth);

      const response = await server.inject({
        method: 'POST',
        url: '/api/auth/sign-out',
        headers: { 'content-type': 'application/json' },
      });

      expect(response.statusCode).toBe(200);
      expect(auth.handle.mock.calls[0]![0].body).toBeNull();
    });

    it('keeps each Set-Cookie header, the status, and the redirect target', async () => {
      const headers = new Headers({ location: 'http://web/welcome' });
      headers.append('set-cookie', 'a=1; Path=/; HttpOnly');
      headers.append('set-cookie', 'b=2; Path=/; HttpOnly');
      const auth = createFakeAuth({
        handle: vi.fn(() =>
          Promise.resolve(new Response(null, { status: 302, headers })),
        ),
      });
      const server = createServer(auth);

      const response = await server.inject({
        method: 'GET',
        url: '/api/auth/magic-link/verify?token=t',
      });

      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe('http://web/welcome');
      expect(response.headers['set-cookie']).toEqual([
        'a=1; Path=/; HttpOnly',
        'b=2; Path=/; HttpOnly',
      ]);
    });

    it('returns the handler body and content type', async () => {
      const auth = createFakeAuth({
        handle: vi.fn(() =>
          Promise.resolve(
            new Response(JSON.stringify({ status: true }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          ),
        ),
      });
      const server = createServer(auth);

      const response = await server.inject({
        method: 'POST',
        url: '/api/auth/sign-in/magic-link',
        headers: { 'content-type': 'application/json' },
        payload: '{}',
      });

      expect(response.json()).toEqual({ status: true });
      expect(response.headers['content-type']).toContain('application/json');
    });
  });
});
