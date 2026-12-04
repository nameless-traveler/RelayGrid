import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Logger } from '@relaygrid/observability';
import type { FastifyInstance, RawServerDefault } from 'fastify';

/** The API's Fastify instance type, which carries the pino logger. */
export type ApiFastifyInstance = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  Logger
>;
