import { createLogger } from '@relaygrid/observability';
import { describe, expect, it, vi } from 'vitest';

import { createBetterAuthPort } from './better-auth.js';

describe('createBetterAuthPort', () => {
  it("sends the library's own failures to our log, with the error", async () => {
    const logger = createLogger({ service: 'api', level: 'silent' });
    const error = vi.spyOn(logger, 'error');
    const auth = createBetterAuthPort({
      // Every query fails.
      database: {} as never,
      baseURL: 'http://localhost:3000',
      secret: 'x'.repeat(32),
      webBaseURL: 'http://localhost:3000',
      sendMagicLink: () => Promise.resolve(),
      logger,
    });

    const response = await auth.handle(
      new Request('http://localhost:3000/api/auth/sign-in/magic-link', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ email: 'ada@example.com' }),
      }),
    );

    expect(response.status).toBe(500);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        route: '/api/auth/*',
        err: expect.any(Error) as Error,
      }),
      expect.stringContaining('Better Auth'),
    );
  });
});
