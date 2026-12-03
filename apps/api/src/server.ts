import { randomUUID } from 'node:crypto';

import {
  evaluateReadiness,
  type Logger,
  type ReadinessCheck,
} from '@relaygrid/observability';
import Fastify, { LogController } from 'fastify';

import { registerAuth } from './auth/plugin.js';
import type { AuthPort } from './auth/port.js';

const safeCorrelationId = /^[a-zA-Z0-9._:-]{1,128}$/;

export interface ApiServerOptions {
  logger: Logger;
  /** Dependencies that must be reachable before the API reports ready. */
  readinessChecks?: readonly ReadinessCheck[];
  /** Enables sign-in and protected routes when provided. */
  auth?: AuthPort;
}

function getCorrelationId(header: string | string[] | undefined): string {
  if (typeof header === 'string' && safeCorrelationId.test(header)) {
    return header;
  }

  return randomUUID();
}

export function createApiServer({
  auth,
  logger,
  readinessChecks = [],
}: ApiServerOptions) {
  const server = Fastify({
    genReqId: (request) => getCorrelationId(request.headers['x-request-id']),
    loggerInstance: logger,
    logController: new LogController({ requestIdLogLabel: 'correlationId' }),
  });

  server.get('/health/live', () => ({ service: 'api', status: 'ok' }));
  server.get('/health/ready', async (request, reply) => {
    const ready = await evaluateReadiness(readinessChecks, request.log);

    if (!ready) {
      return reply.code(503).send({ service: 'api', status: 'unavailable' });
    }

    return { service: 'api', status: 'ready' };
  });

  if (auth) {
    registerAuth(server, auth);
  }

  return server;
}
