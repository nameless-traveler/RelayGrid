import { randomUUID } from 'node:crypto';

import type { Logger } from '@relaygrid/observability';
import Fastify, { LogController } from 'fastify';

const safeCorrelationId = /^[a-zA-Z0-9._:-]{1,128}$/;

export interface ApiServerOptions {
  logger: Logger;
}

function getCorrelationId(header: string | string[] | undefined): string {
  if (typeof header === 'string' && safeCorrelationId.test(header)) {
    return header;
  }

  return randomUUID();
}

export function createApiServer({ logger }: ApiServerOptions) {
  const server = Fastify({
    genReqId: (request) => getCorrelationId(request.headers['x-request-id']),
    loggerInstance: logger,
    logController: new LogController({ requestIdLogLabel: 'correlationId' }),
    requestIdHeader: 'x-request-id',
  });

  server.get('/health/live', () => ({ service: 'api', status: 'ok' }));
  server.get('/health/ready', () => ({ service: 'api', status: 'ready' }));

  return server;
}
