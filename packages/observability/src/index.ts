import pino, { type Logger } from 'pino';

import { describeError, withoutQueryStrings } from './redact.js';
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

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A request as it is logged: the route it matched, with only the UUIDs filled
 * in, never the path or the `Host`, which the caller writes.
 */
function requestLine(request: {
  method?: string;
  ip?: string;
  socket?: { remotePort?: number };
  routeOptions?: { url?: string | undefined };
  params?: unknown;
}) {
  const params = (request.params ?? {}) as Record<string, unknown>;
  const url = request.routeOptions?.url?.replace(
    /:(\w+)/g,
    (placeholder, name: string) => {
      const value = params[name];

      return typeof value === 'string' && uuid.test(value)
        ? value
        : placeholder;
    },
  );

  return {
    method: request.method,
    url: url ?? 'unmatched',
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort,
  };
}

/** An error by what may be said of it, and a text without query strings. */
function safeValue(value: unknown): unknown {
  if (value instanceof Error) return describeError(value);

  return typeof value === 'string' ? withoutQueryStrings(value) : value;
}

/** The same for each field. `err` and `req` have serializers of their own. */
function safeFields(value: unknown): unknown {
  // An error here goes to pino, which puts it under `err`.
  if (typeof value !== 'object' || value === null || value instanceof Error) {
    return typeof value === 'string' ? withoutQueryStrings(value) : value;
  }

  if (Object.getPrototypeOf(value) !== Object.prototype) return value;

  return Object.fromEntries(
    Object.entries(value).map(([name, field]) => [
      name,
      name === 'err' || name === 'req' ? field : safeValue(field),
    ]),
  );
}

/**
 * The arguments of one log call, safe to write. Without a message pino would
 * use the error's own, so it gets the safe one here.
 */
function safeArguments([first, ...rest]: unknown[]): unknown[] {
  const others = rest.map(safeValue);
  const fields = safeFields(first);
  const error =
    first instanceof Error ? first : (first as { err?: unknown } | null)?.err;

  return others.length === 0 && error instanceof Error
    ? [fields, describeError(error).message]
    : [fields, ...others];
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
      err: (error: unknown) => describeError(error),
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
export { errorText, withoutQueryStrings } from './redact.js';
export {
  reportCrashes,
  startTelemetry,
  type ReportContext,
  type Span,
  type Telemetry,
} from './telemetry.js';
