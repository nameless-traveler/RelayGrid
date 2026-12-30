import { inspect } from 'node:util';

import { createLogger } from '@relaygrid/observability';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBetterAuthPort } from './better-auth.js';

const web = 'http://localhost:3000';

describe('createBetterAuthPort', () => {
  let log = '';
  let printed: unknown[][] = [];

  beforeEach(() => {
    log = '';
    printed = [];
    for (const name of ['error', 'warn', 'log', 'info'] as const) {
      vi.spyOn(console, name).mockImplementation(
        (...args) => void printed.push(args),
      );
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const logger = () =>
    createLogger({
      service: 'api',
      destination: { write: (line) => void (log += line) },
    });
  const auth = (more: { logger?: ReturnType<typeof createLogger> } = {}) =>
    createBetterAuthPort({
      // Every query fails.
      database: {} as never,
      baseURL: web,
      secret: 'x'.repeat(32),
      webBaseURL: web,
      sendMagicLink: () => Promise.resolve(),
      logger: logger(),
      ...more,
    });
  const ask = (body: object, headers: Record<string, string> = {}) =>
    auth().handle(
      new Request(`${web}/api/auth/sign-in/magic-link`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: web,
          ...headers,
        },
        body: JSON.stringify({ email: 'ada@example.com', ...body }),
      }),
    );

  it('sends an unexpected failure to our log, and nothing to the console', async () => {
    const response = await ask({});

    expect(response.status).toBe(500);
    expect(log).toContain('"route":"/api/auth/*"');
    expect(log).toContain('Better Auth: request failed');
    expect(printed).toEqual([]);
    expect(log).not.toContain('ada@example.com');
  });

  const elsewhere = 'http://elsewhere.test/?who=carol@example.test';

  it.each([
    ['callbackURL', { callbackURL: elsewhere }, {}],
    ['newUserCallbackURL', { newUserCallbackURL: elsewhere }, {}],
    ['errorCallbackURL', { errorCallbackURL: elsewhere }, {}],
    ['origin', {}, { origin: elsewhere }],
  ])(
    'logs that a %s was refused, not what it was',
    async (name, body, headers) => {
      const response = await ask(body, headers);

      expect(response.status).toBe(403);
      expect(log).toContain(`Better Auth: Invalid ${name}"`);
      expect(log + inspect(printed)).not.toMatch(/elsewhere|carol/);
    },
  );

  it('does the same for a callbackURL in a link', async () => {
    const response = await auth().handle(
      new Request(
        `${web}/api/auth/magic-link/verify?token=t&callbackURL=${encodeURIComponent(elsewhere)}`,
      ),
    );

    expect(response.status).toBe(403);
    expect(log).toContain('Better Auth: Invalid callbackURL"');
    expect(log + inspect(printed)).not.toMatch(/elsewhere|carol/);
  });
});
