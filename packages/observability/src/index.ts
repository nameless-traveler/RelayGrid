import pino, { type Logger } from 'pino';

export interface LoggerConfiguration {
  bindings?: Record<string, unknown>;
  level?: string;
  service: string;
}

export function createLogger({
  bindings = {},
  level = 'info',
  service,
}: LoggerConfiguration): Logger {
  return pino({
    base: {
      service,
      ...bindings,
    },
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'request.headers.authorization',
        'request.headers.cookie',
      ],
      remove: true,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

export function withCorrelationId(
  logger: Logger,
  correlationId: string,
): Logger {
  return logger.child({ correlationId });
}

export {
  defaultReadinessTimeoutMs,
  evaluateReadiness,
  type ReadinessCheck,
  type ReadinessLogger,
} from './readiness.js';
export type { Logger } from 'pino';
