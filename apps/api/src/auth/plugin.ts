import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { unauthenticated } from '../http/errors.js';
import type { ApiFastifyInstance } from '../types.js';

import {
  clientAddressHeader,
  type AuthenticatedSession,
  type AuthPort,
} from './port.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the session guard on protected routes; null elsewhere. */
    authSession: AuthenticatedSession | null;
  }
}

const hopByHopHeaders = new Set(['content-length', 'transfer-encoding']);

/**
 * Some proxies write `address:port`, an IPv6 address then in brackets. The port
 * changes with each connection and is no part of who the client is.
 */
function withoutPort(address: string): string {
  // Without brackets a port follows only an address that has no other colon.
  const parts = /^\[([^\]]*)\](?::\d+)?$|^([^:]*):\d+$/.exec(address);

  return parts?.[1] ?? parts?.[2] ?? address;
}

async function forwardToAuth(
  auth: AuthPort,
  request: FastifyRequest,
  reply: FastifyReply,
  clientIpHeader: string | undefined,
): Promise<FastifyReply> {
  const headers = fromNodeHeaders(request.headers);
  headers.delete(clientAddressHeader);
  // Only the last value. A proxy appends the address it saw, so anything
  // before it is the caller's own claim.
  const written =
    clientIpHeader && headers.get(clientIpHeader)?.split(',').at(-1)?.trim();
  const address = written && withoutPort(written);
  if (address) headers.set(clientAddressHeader, address);
  // The body was read verbatim below, but let the runtime recompute framing.
  headers.delete('content-length');

  const body = typeof request.body === 'string' ? request.body : '';
  // The address as the request named it, which Better Auth compares with an
  // `Origin: null`. A `Host` that is no address would throw here.
  const named = `${request.protocol}://${request.host}`;
  const url = new URL(
    request.url,
    URL.canParse(named) ? named : 'http://api.internal',
  );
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
  return async function requireSession(request: FastifyRequest): Promise<void> {
    const session = await auth.getSession(fromNodeHeaders(request.headers));

    if (!session) {
      throw unauthenticated();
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
 * Mounts the sign-in endpoints and the first protected route, and returns the
 * session guard. Every protected route uses it: `{ preHandler: requireSession }`.
 */
export function registerAuth(
  server: ApiFastifyInstance,
  auth: AuthPort,
  clientIpHeader?: string,
): ReturnType<typeof createSessionGuard> {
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
      handler: (request, reply) =>
        forwardToAuth(auth, request, reply, clientIpHeader),
    });

    done();
  });

  server.get('/v1/me', { preHandler: requireSession }, (request) => {
    const { id, email, name } = getAuthSession(request).user;

    // Only what the contract promises, whatever else the session holds.
    return { user: { id, email, name } };
  });

  return requireSession;
}
