import type { Logger } from '@relaygrid/observability';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { schema, type Database } from '@relaygrid/db';
import { betterAuth } from 'better-auth';
import { magicLink } from 'better-auth/plugins';

import type { AuthPort, SendMagicLink } from './port.js';

export interface BetterAuthPortOptions {
  database: Database;
  /** Public URL of this API, where `/api/auth/*` is served and links point. */
  baseURL: string;
  secret: string;
  /** Web app origin that may call the endpoints and receives redirects. */
  webBaseURL: string;
  sendMagicLink: SendMagicLink;
  /** Where Better Auth's own messages go; it prints them otherwise. */
  logger?: Logger;
}

/** Magic links are valid for five minutes and work once. */
export const magicLinkLifetimeSeconds = 300;

export function createBetterAuthPort({
  baseURL,
  database,
  secret,
  sendMagicLink,
  webBaseURL,
  logger,
}: BetterAuthPortOptions): AuthPort {
  const auth = betterAuth({
    appName: 'Relaygrid',
    // It answers its own failures, so they never reach the API's error
    // handler. Logging them here is what gets them reported.
    ...(logger && {
      logger: {
        log(level, message, ...details: unknown[]) {
          const error = details.find((detail) => detail instanceof Error);

          logger[level](
            { route: '/api/auth/*', ...(error && { err: error }) },
            `Better Auth: ${message}`,
          );
        },
      },
    }),
    baseURL,
    secret,
    trustedOrigins: [webBaseURL],
    database: drizzleAdapter(database, {
      provider: 'pg',
      schema,
      usePlural: true,
    }),
    advanced: {
      database: { generateId: 'uuid' },
      // Better Auth skips its callback-URL and origin checks in test
      // environments unless this is set. Pin it so tests exercise the same
      // protection as production: a link with an untrusted callback is refused.
      disableOriginCheck: false,
    },
    plugins: [
      magicLink({
        expiresIn: magicLinkLifetimeSeconds,
        storeToken: 'hashed',
        sendMagicLink: async ({ email, url }) => {
          await sendMagicLink({ email, url });
        },
      }),
    ],
  });

  return {
    handle: (request) => auth.handler(request),
    async getSession(headers) {
      const result = await auth.api.getSession({ headers });

      if (!result) {
        return null;
      }

      return {
        user: {
          id: result.user.id,
          email: result.user.email,
          name: result.user.name,
        },
        session: {
          id: result.session.id,
          expiresAt: result.session.expiresAt,
        },
      };
    },
  };
}
