import pino, { type Logger } from 'pino';

import type { ReportContext, Telemetry } from './telemetry.js';

export interface LoggerConfiguration {
  bindings?: Record<string, unknown>;
  level?: string;
  service: string;
  /** Also reports every error logged with an `Error` in it. */
  telemetry?: Telemetry | undefined;
}

export function createLogger({
  bindings = {},
  level = 'info',
  service,
  telemetry,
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
    ...(telemetry?.enabled && {
      hooks: {
        logMethod(args, method, level) {
          // 50 is pino's `error`; `fatal` is above it.
          if (level >= 50) report(telemetry, this.bindings(), args[0]);
          method.apply(this, args);
        },
      },
    }),
  });
}

function report(
  telemetry: Telemetry,
  bindings: Record<string, unknown>,
  logged: unknown,
): void {
  const fields: Record<string, unknown> =
    logged instanceof Error ? { err: logged } : { ...(logged as object) };

  if (!(fields['err'] instanceof Error)) return;

  const context: ReportContext = {};

  for (const name of [
    'correlationId',
    'eventType',
    'method',
    'route',
  ] as const) {
    const value = fields[name] ?? bindings[name];

    if (typeof value === 'string') context[name] = value;
  }

  telemetry.report(fields['err'], context);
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
export { SpanKind } from '@opentelemetry/api';
export {
  reportCrashes,
  startTelemetry,
  type ReportContext,
  type Span,
  type Telemetry,
} from './telemetry.js';
