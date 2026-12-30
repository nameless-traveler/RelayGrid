import type { Logger } from '@relaygrid/observability';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { schema, type Database } from '@relaygrid/db';
import { betterAuth } from 'better-auth';
import { magicLink } from 'better-auth/plugins';

import {
  clientAddressHeader,
  type AuthPort,
  type SendMagicLink,
} from './port.js';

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
  /** Better Auth limits requests in production only; a test turns it on. */
  rateLimit?: boolean;
}

/**
 * Better Auth puts what a caller sent into some of its messages: "Invalid
 * origin: ..." and the same for each callback address. Keep only the name.
 */
const withoutRejectedValue = (message: string) =>
  message.replace(/^(Invalid [^:]*):[\s\S]*/, '$1');

/** Magic links are valid for five minutes and work once. */
export const magicLinkLifetimeSeconds = 300;

export function createBetterAuthPort({
  baseURL,
  database,
  secret,
  sendMagicLink,
  webBaseURL,
  logger,
  rateLimit,
}: BetterAuthPortOptions): AuthPort {
  const auth = betterAuth({
    appName: 'Relaygrid',
    // It answers its own failures, so they never reach the API's error
    // handler. Logging them here is what gets them reported.
    ...(logger && {
      logger: {
        // Below this it quotes addresses and URLs in its advice.
        level: 'warn' as const,
        log(level, message: unknown, ...details: unknown[]) {
          // Some of its calls pass the error itself as the message.
          const error = [message, ...details].find(
            (detail) => detail instanceof Error,
          );

          logger[level](
            { route: '/api/auth/*', ...(error && { err: error }) },
            typeof message === 'string'
              ? `Better Auth: ${withoutRejectedValue(message)}`
              : 'Better Auth: failed',
          );
        },
      },
      // Or its router prints an error it did not expect straight to the
      // console, whole. `handle` logs it instead.
      onAPIError: { throw: true },
    }),
    baseURL,
    secret,
    ...(rateLimit !== undefined && { rateLimit: { enabled: rateLimit } }),
    trustedOrigins: [webBaseURL],
    database: drizzleAdapter(database, {
      provider: 'pg',
      schema,
      usePlural: true,
    }),
    advanced: {
      database: { generateId: 'uuid' },
      // The one header the API sets itself (`plugin.ts`). `X-Forwarded-For`
      // is not read here, since a caller can send it.
      ipAddress: { ipAddressHeaders: [clientAddressHeader] },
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
    async handle(request) {
      try {
        const response = await auth.handler(request);

        // An error it meant to answer with is not logged by it any more.
        if (response.status >= 500) {
          logger?.error(
            {
              route: '/api/auth/*',
              err: new Error(`Better Auth answered ${response.status}`),
            },
            'Better Auth: answered with an error',
          );
        }

        return response;
      } catch (error) {
        logger?.error(
          { route: '/api/auth/*', err: error },
          'Better Auth: request failed',
        );

        return new Response(null, { status: 500 });
      }
    },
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
