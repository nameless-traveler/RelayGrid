import { randomUUID } from 'node:crypto';

import {
  evaluateReadiness,
  type Logger,
  type ReadinessCheck,
} from '@relaygrid/observability';
import Fastify, { LogController } from 'fastify';

const safeCorrelationId = /^[a-zA-Z0-9._:-]{1,128}$/;

export interface WorkerHealthServerOptions {
  logger: Logger;
  /** Dependencies that must be reachable before the worker reports ready. */
  readinessChecks?: readonly ReadinessCheck[];
}

function getCorrelationId(header: string | string[] | undefined): string {
  if (typeof header === 'string' && safeCorrelationId.test(header)) {
    return header;
  }

  return randomUUID();
}

export function createWorkerHealthServer({
  logger,
  readinessChecks = [],
}: WorkerHealthServerOptions) {
  const server = Fastify({
    genReqId: (request) => getCorrelationId(request.headers['x-request-id']),
    loggerInstance: logger,
    logController: new LogController({ requestIdLogLabel: 'correlationId' }),
  });

  server.get('/health/live', () => ({ service: 'worker', status: 'ok' }));
  server.get('/health/ready', async (request, reply) => {
    const ready = await evaluateReadiness(readinessChecks, request.log);

    if (!ready) {
      return reply.code(503).send({ service: 'worker', status: 'unavailable' });
    }

    return { service: 'worker', status: 'ready' };
  });

  return server;
}
