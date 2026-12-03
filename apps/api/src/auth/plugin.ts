import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Logger } from '@relaygrid/observability';
import { fromNodeHeaders } from 'better-auth/node';
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  RawServerDefault,
} from 'fastify';

import type { AuthenticatedSession, AuthPort } from './port.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the session guard on protected routes; null elsewhere. */
    authSession: AuthenticatedSession | null;
  }
}

const hopByHopHeaders = new Set(['content-length', 'transfer-encoding']);

async function forwardToAuth(
  auth: AuthPort,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const headers = fromNodeHeaders(request.headers);
  // The body was read verbatim below, but let the runtime recompute framing.
  headers.delete('content-length');

  const body = typeof request.body === 'string' ? request.body : '';
  const url = new URL(request.url, `${request.protocol}://${request.host}`);
  const response = await auth.handle(
    new Request(url, {
      method: request.method,
      headers,
      ...(body === '' || request.method === 'GET' ? {} : { body }),
    }),
  );

  reply.status(response.status);

  for (const [name, value] of response.headers) {
    // Set-Cookie must stay a list: joining cookies into one header breaks them.
    if (name !== 'set-cookie' && !hopByHopHeaders.has(name)) {
      void reply.header(name, value);
    }
  }

  const cookies = response.headers.getSetCookie();

  if (cookies.length > 0) {
    void reply.header('set-cookie', cookies);
  }

  return reply.send(Buffer.from(await response.arrayBuffer()));
}

/** Rejects requests without a valid session and exposes it as `authSession`. */
export function createSessionGuard(auth: AuthPort) {
  return async function requireSession(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const session = await auth.getSession(fromNodeHeaders(request.headers));

    if (!session) {
      await reply.code(401).send({
        error: {
          code: 'unauthenticated',
          message: 'Authentication is required.',
        },
      });

      return;
    }

    request.authSession = session;
  };
}

/** Returns the session the guard attached; only call it in guarded routes. */
export function getAuthSession(request: FastifyRequest): AuthenticatedSession {
  if (!request.authSession) {
    throw new Error('getAuthSession was called on a route without the guard.');
  }

  return request.authSession;
}

/**
 * Mounts the sign-in endpoints and the first protected route. The guard is
 * the pattern every later route uses: `{ preHandler: requireSession }`.
 */
export function registerAuth(
  server: FastifyInstance<
    RawServerDefault,
    IncomingMessage,
    ServerResponse,
    Logger
  >,
  auth: AuthPort,
): void {
  const requireSession = createSessionGuard(auth);

  server.decorateRequest('authSession', null);

  // Scoped so the raw-body parser applies to the auth endpoints only.
  void server.register((scope, _options, done) => {
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'string' },
      (_request, body, parseDone) => {
        parseDone(null, body);
      },
    );

    scope.route({
      method: ['GET', 'POST'],
      url: '/api/auth/*',
      handler: (request, reply) => forwardToAuth(auth, request, reply),
    });

    done();
  });

  server.get('/v1/me', { preHandler: requireSession }, (request) => ({
    user: getAuthSession(request).user,
  }));
}
