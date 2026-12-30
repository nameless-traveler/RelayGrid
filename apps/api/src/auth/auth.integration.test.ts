import { smtpConnection } from '@relaygrid/config';
import type { DatabaseConnection } from '@relaygrid/db';
import { createTestDatabase, type TestDatabase } from '@relaygrid/db/testing';
import { createLogger } from '@relaygrid/observability';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createApiServer } from '../server.js';

import { createBetterAuthPort } from './better-auth.js';
import { createMagicLinkMailer } from './mailer.js';
import type { MagicLinkMessage } from './port.js';

const apiUrl = 'http://localhost:4000';
const webUrl = 'http://localhost:3000';
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Turns Set-Cookie headers into the Cookie header a browser would send. */
function cookieHeader(setCookie: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];

  return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

function hasSessionCookie(setCookie: string | string[] | undefined): boolean {
  return cookieHeader(setCookie).includes('session_token=');
}

describe('magic-link sign-in', () => {
  const sent: MagicLinkMessage[] = [];
  let database: TestDatabase;
  // The API runs as the restricted runtime role, so the tests do too.
  let connection: DatabaseConnection;
  let server: ReturnType<typeof createApiServer>;

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_auth_it' });
    connection = database.runtime;

    server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      auth: createBetterAuthPort({
        baseURL: apiUrl,
        database: connection.db,
        secret: 'integration-test-secret-with-at-least-32-chars',
        sendMagicLink: (message) => {
          sent.push(message);

          return Promise.resolve();
        },
        webBaseURL: webUrl,
      }),
    });
    await server.ready();
  });

  afterAll(async () => {
    await server?.close();
    await database?.drop();
  });

  async function requestLink(email: string, callbackURL = `${webUrl}/`) {
    const before = sent.length;
    const response = await server.inject({
      method: 'POST',
      url: '/api/auth/sign-in/magic-link',
      headers: { 'content-type': 'application/json', origin: webUrl },
      payload: JSON.stringify({ email, callbackURL }),
    });

    // Only a message sent by this request counts; never reuse an older one.
    return {
      response,
      message: sent.length > before ? sent.at(-1) : undefined,
    };
  }

  function followLink(link: string) {
    const url = new URL(link);

    return server.inject({
      method: 'GET',
      url: `${url.pathname}${url.search}`,
    });
  }

  async function signIn(email: string) {
    const { message } = await requestLink(email);
    const verified = await followLink(message!.url);

    return { message: message!, verified };
  }

  it('emails a one-time link that points at the API', async () => {
    const before = sent.length;

    const { response, message } = await requestLink('first@example.com');

    expect(response.statusCode).toBe(200);
    expect(sent).toHaveLength(before + 1);
    expect(message?.email).toBe('first@example.com');
    expect(message?.url).toContain(
      `${apiUrl}/api/auth/magic-link/verify?token=`,
    );
  });

  it('signs the user in, redirects to the web app, and sets a session cookie', async () => {
    const { verified } = await signIn('ada@example.com');

    expect(verified.statusCode).toBe(302);
    expect(verified.headers.location).toBe(`${webUrl}/`);
    expect(hasSessionCookie(verified.headers['set-cookie'])).toBe(true);

    const me = await server.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { cookie: cookieHeader(verified.headers['set-cookie']) },
    });

    expect(me.statusCode).toBe(200);
    expect(me.json().user).toMatchObject({ email: 'ada@example.com' });
    expect(me.json().user.id).toMatch(uuidPattern);
  });

  it('creates the user with a verified email on first sign-in only', async () => {
    await signIn('repeat@example.com');
    await signIn('repeat@example.com');

    const users = await connection.pool.query(
      'select id, email_verified from users where email = $1',
      ['repeat@example.com'],
    );
    const sessions = await connection.pool.query(
      'select count(*)::int as count from sessions where user_id = $1',
      [users.rows[0].id],
    );

    expect(users.rows).toHaveLength(1);
    expect(users.rows[0].email_verified).toBe(true);
    expect(sessions.rows[0].count).toBe(2);
  });

  it('keeps protected routes closed without a valid session', async () => {
    const none = await server.inject({ method: 'GET', url: '/v1/me' });
    const forged = await server.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { cookie: 'better-auth.session_token=forged.value' },
    });

    expect(none.statusCode).toBe(401);
    expect(forged.statusCode).toBe(401);
  });

  it('accepts each link only once', async () => {
    const { message, verified } = await signIn('once@example.com');
    expect(verified.statusCode).toBe(302);

    const again = await followLink(message.url);

    expect(hasSessionCookie(again.headers['set-cookie'])).toBe(false);
  });

  it('refuses an expired link', async () => {
    const { message } = await requestLink('expired@example.com');
    await connection.pool.query(
      "update verifications set expires_at = now() - interval '1 minute'",
    );

    const verified = await followLink(message!.url);

    expect(hasSessionCookie(verified.headers['set-cookie'])).toBe(false);
  });

  it('stores only a hash of the token', async () => {
    const { message } = await requestLink('hashed@example.com');
    const token = new URL(message!.url).searchParams.get('token')!;

    const rows = await connection.pool.query(
      'select identifier, value from verifications',
    );
    const stored = JSON.stringify(rows.rows);

    expect(token.length).toBeGreaterThan(10);
    expect(stored).not.toContain(token);
  });

  it('refuses an untrusted callback URL without sending a link', async () => {
    // Guards against an open redirect after sign-in: an attacker must not be
    // able to request a link for someone else that lands on their own site.
    const { message, response } = await requestLink(
      'evil@example.com',
      'https://evil.example/',
    );

    expect(response.statusCode).toBe(403);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(message).toBeUndefined();
  });

  it('rejects a malformed address without sending anything', async () => {
    const before = sent.length;

    const invalid = await requestLink('not-an-email');

    expect(invalid.response.statusCode).toBe(400);
    expect(sent).toHaveLength(before);
  });

  it('ends the session on sign-out', async () => {
    const { verified } = await signIn('leaving@example.com');
    const cookie = cookieHeader(verified.headers['set-cookie']);

    const signOut = await server.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: {
        'content-type': 'application/json',
        cookie,
        origin: webUrl,
      },
      payload: '{}',
    });
    const me = await server.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { cookie },
    });

    expect(signOut.statusCode).toBe(200);
    expect(me.statusCode).toBe(401);
  });
});

describe('the sign-in limit', () => {
  let database: TestDatabase;
  let server: ReturnType<typeof createApiServer>;

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_limit_it' });
    server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      // A header the front proxy overwrites.
      clientIpHeader: 'x-real-ip',
      auth: createBetterAuthPort({
        baseURL: apiUrl,
        database: database.runtime.db,
        secret: 'integration-test-secret-with-at-least-32-chars',
        sendMagicLink: () => Promise.resolve(),
        webBaseURL: webUrl,
        // Off outside production unless asked for.
        rateLimit: true,
      }),
    });
    await server.ready();
  });

  afterAll(async () => {
    await server?.close();
    await database?.drop();
  });

  const ask = async (headers: Record<string, string>) =>
    (
      await server.inject({
        method: 'POST',
        url: '/api/auth/sign-in/magic-link',
        headers: {
          'content-type': 'application/json',
          origin: webUrl,
          ...headers,
        },
        payload: JSON.stringify({ email: 'limit@example.com' }),
      })
    ).statusCode;
  const times = async (
    count: number,
    headers: (i: number) => Record<string, string>,
  ) => {
    const answers = [];
    for (let i = 0; i < count; i++) answers.push(await ask(headers(i)));

    return answers;
  };

  it('counts each client, whatever the client claims to be', async () => {
    const fiveThenRefused = [200, 200, 200, 200, 200, 429, 429];

    // One client, claiming a new address each time in the headers it can send.
    await expect(
      times(7, (i) => ({
        'x-real-ip': '203.0.113.1',
        'x-forwarded-for': `198.51.100.${i}`,
        'x-relaygrid-client-ip': `192.0.2.${i}`,
      })),
    ).resolves.toEqual(fiveThenRefused);
    // Another client has a count of its own.
    await expect(
      times(7, () => ({ 'x-real-ip': '203.0.113.2' })),
    ).resolves.toEqual(fiveThenRefused);
  });

  // Each connection comes from another port, and some proxies write it.
  it.each([
    ['IPv4', '198.51.100.1', '198.51.100.2'],
    // Two networks: an IPv6 client is counted by its /64.
    ['IPv6', '[2001:db8:1::1]', '[2001:db8:2::1]'],
  ])(
    'keeps a count for each %s client whose proxy adds a port',
    async (_, one, two) => {
      const fiveThenRefused = [200, 200, 200, 200, 200, 429, 429];

      for (const client of [one, two]) {
        await expect(
          times(7, (i) => ({ 'x-real-ip': `${client}:${5001 + i}` })),
        ).resolves.toEqual(fiveThenRefused);
      }
    },
  );
});

describe('a sign-in mail the server refuses', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_mail_it' });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await database?.drop();
  });

  it('leaves the address out of the log and off the console', async () => {
    let log = '';
    const printed: unknown[][] = [];
    for (const name of ['error', 'warn', 'log', 'info'] as const) {
      vi.spyOn(console, name).mockImplementation(
        (...args) => void printed.push(args),
      );
    }
    const logger = createLogger({
      service: 'api',
      destination: { write: (line) => void (log += line) },
    });
    const address = 'refused.person@example.com';
    const server = createApiServer({
      logger,
      auth: createBetterAuthPort({
        logger,
        baseURL: apiUrl,
        database: database.runtime.db,
        secret: 'integration-test-secret-with-at-least-32-chars',
        webBaseURL: webUrl,
        sendMagicLink: createMagicLinkMailer(
          {
            from: 'a@b.test',
            linkLifetimeMinutes: 5,
            connection: smtpConnection({
              SMTP_HOST: 'localhost',
              SMTP_PORT: 25,
              NODE_ENV: 'test',
            }),
          },
          {
            // As nodemailer reports a refused recipient.
            sendMail: () =>
              Promise.reject(
                Object.assign(new Error(`550 <${address}> unknown`), {
                  command: 'RCPT TO',
                  responseCode: 550,
                  rejected: [address],
                }),
              ),
          },
        ),
      }),
    });

    const response = await server.inject({
      method: 'POST',
      url: '/api/auth/sign-in/magic-link',
      headers: { 'content-type': 'application/json', origin: webUrl },
      payload: JSON.stringify({ email: address }),
    });
    await server.close();

    expect(response.statusCode).toBe(500);
    expect(log).toContain('"type":"MailError"');
    expect(log).toContain('"responseCode":550');
    expect(printed).toEqual([]);
    expect(log).not.toContain('refused.person');
  });
});

describe('a sign-in failure inside the library', () => {
  let database: TestDatabase;
  let server: ReturnType<typeof createApiServer>;
  let cookie: string;
  let log = '';

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_fail_it' });
    const logger = createLogger({
      service: 'api',
      destination: { write: (line) => void (log += line) },
    });
    const links: string[] = [];
    server = createApiServer({
      logger,
      auth: createBetterAuthPort({
        logger,
        baseURL: apiUrl,
        database: database.runtime.db,
        secret: 'integration-test-secret-with-at-least-32-chars',
        webBaseURL: webUrl,
        sendMagicLink: ({ url }) => (links.push(url), Promise.resolve()),
      }),
    });
    await server.inject({
      method: 'POST',
      url: '/api/auth/sign-in/magic-link',
      headers: { 'content-type': 'application/json', origin: webUrl },
      payload: JSON.stringify({ email: 'fails@example.com' }),
    });
    const link = new URL(links[0]!);
    const verified = await server.inject(link.pathname + link.search);
    cookie = cookieHeader(verified.headers['set-cookie']);
  });

  afterAll(async () => {
    await server?.close();
    await database?.drop();
  });

  // Both only in this test's own database.
  const sql = (text: string) => database.owner.pool.query(text);

  it('logs no session token when the session cannot be read', async () => {
    const token = decodeURIComponent(cookie.split('=')[1]!).split('.')[0]!;
    log = '';
    await sql('revoke select on sessions from relaygrid_app');

    try {
      const response = await server.inject({
        url: '/v1/me',
        headers: { cookie },
      });

      expect(response.statusCode).toBe(500);
    } finally {
      await sql('grant select on sessions to relaygrid_app');
    }

    expect(token.length).toBeGreaterThan(20);
    // Why it failed is still there.
    expect(log).toContain('42501');
    expect(log).not.toContain(token);
  });

  it('logs a state it cannot read without repeating it', async () => {
    log = '';

    await server.inject(
      `/api/auth/callback/x?state=${encodeURIComponent('typed by carol@example.test')}`,
    );

    expect(log).toContain('Better Auth:');
    expect(log).not.toContain('carol');
  });

  it('still says why the list of sessions failed', async () => {
    log = '';
    // Fails the one query that lists a user's sessions, and no other.
    await sql('alter table sessions enable row level security');
    await sql(`create policy fails on sessions using (case
      when current_query() like '%"sessions"."user_id" = $1%'
      then 1 / (length(current_query()) * 0) = 1 else true end)`);

    try {
      const response = await server.inject({
        url: '/api/auth/list-sessions',
        headers: { cookie },
      });

      expect(response.statusCode).toBe(500);
    } finally {
      await sql('drop policy fails on sessions');
      await sql('alter table sessions disable row level security');
    }

    // Division by zero.
    expect(log).toContain('22012');
    expect(log).not.toContain('replace is not a function');
  });
});
