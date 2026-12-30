import { randomUUID } from 'node:crypto';

import {
  evaluateReadiness,
  type Logger,
  type ReadinessCheck,
} from '@relaygrid/observability';
import Fastify, { LogController } from 'fastify';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WorkerHealthServerOptions {
  logger: Logger;
  /** Dependencies that must be reachable before the worker reports ready. */
  readinessChecks?: readonly ReadinessCheck[];
}

function getCorrelationId(header: string | string[] | undefined): string {
  // Only a UUID: anything else would put a caller's text on every log line.
  if (typeof header === 'string' && uuid.test(header)) {
    return header;
  }

  return randomUUID();
}

/** Fastify's "Route ... not found" line names the path; ours is enough. */
class RequestLines extends LogController {
  override routeNotFound(): void {
    // The "incoming request" line already says that no route matched.
  }
}

export function createWorkerHealthServer({
  logger,
  readinessChecks = [],
}: WorkerHealthServerOptions) {
  const server = Fastify({
    genReqId: (request) => getCorrelationId(request.headers['x-request-id']),
    loggerInstance: logger,
    logController: new RequestLines({ requestIdLogLabel: 'correlationId' }),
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
