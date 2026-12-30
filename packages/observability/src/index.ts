import pino, { type Logger } from 'pino';

import { withoutQueryStrings, withoutSecrets } from './redact.js';
import type { ReportContext, Telemetry } from './telemetry.js';

export interface LoggerConfiguration {
  bindings?: Record<string, unknown>;
  level?: string;
  service: string;
  /** Also reports every error logged with an `Error` in it. */
  telemetry?: Telemetry | undefined;
  /** Where the lines go, instead of standard output; tests read them. */
  destination?: { write(line: string): void };
}

/**
 * A request as it is logged: the path without its query string, and no `Host`,
 * which the caller writes.
 */
function requestLine(request: {
  method?: string;
  url?: string;
  ip?: string;
  socket?: { remotePort?: number };
}) {
  return {
    method: request.method,
    url: request.url?.split('?')[0],
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort,
  };
}

/**
 * The arguments of one log call, safe to write. Without a message pino would
 * use the error's own, so it gets the safe one here.
 */
function safeArguments([first, ...rest]: unknown[]): unknown[] {
  const others = rest.map((value) => withoutSecrets(value));

  if (typeof first === 'string') {
    return [withoutQueryStrings(first), ...others];
  }

  const error =
    first instanceof Error ? first : (first as { err?: unknown } | null)?.err;

  return others.length === 0 && error instanceof Error
    ? [first, (withoutSecrets(error) as Error).message]
    : [first, ...others];
}

export function createLogger({
  bindings = {},
  level = 'info',
  service,
  telemetry,
  destination,
}: LoggerConfiguration): Logger {
  const options = {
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
    // Fastify keeps these over its own.
    serializers: {
      req: requestLine,
      err: (error: unknown) =>
        pino.stdSerializers.err(withoutSecrets(error) as Error),
    },
    hooks: {
      logMethod(
        this: Logger,
        args: Parameters<pino.LogFn>,
        method: pino.LogFn,
        level: number,
      ) {
        // 50 is pino's `error`; `fatal` is above it.
        if (telemetry?.enabled && level >= 50) {
          report(telemetry, this.bindings(), args[0]);
        }

        method.apply(this, safeArguments(args) as Parameters<pino.LogFn>);
      },
    },
  };

  return destination ? pino(options, destination) : pino(options);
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
export { MailError } from './mail-error.js';
export { withoutQueryStrings, withoutSecrets } from './redact.js';
export {
  reportCrashes,
  startTelemetry,
  type ReportContext,
  type Span,
  type Telemetry,
} from './telemetry.js';
