import { SpanKind, SpanStatusCode, type Attributes } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import {
  defaultStackParser,
  makeNodeTransport,
  NodeClient,
  Scope,
  type ErrorEvent,
} from '@sentry/node';

import { errorText } from './redact.js';

/**
 * Error reports (Sentry) and traces (OpenTelemetry) for the server processes,
 * both off until configured.
 *
 * Nothing about a person or their work may leave: an error's message is never
 * sent, since database and library messages quote emails, names and query
 * values. A report is the kind of error, where in the code it was thrown, and
 * the tags below. The correlation id finds the full error in our own logs.
 */
export interface ReportContext {
  /** Lets a report be matched to the log lines of the same request. */
  correlationId?: string;
  eventType?: string;
  method?: string;
  /** The route template, never the path that was asked for. */
  route?: string;
}

export interface Span {
  end(result?: { status?: number; failed?: boolean }): void;
}

export interface Telemetry {
  readonly enabled: boolean;
  report(error: unknown, context?: ReportContext): void;
  /** `attributes` must hold no personal or tenant data. */
  startSpan(name: string, attributes?: Attributes, kind?: SpanKind): Span;
  /** Sends what is still waiting. */
  flush(): Promise<void>;
}

const flushTimeoutMilliseconds = 2000;
/** The same error from the same place is sent once in this long. */
const repeatAfterMilliseconds = 60_000;
const word = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;
// A caller may send its own correlation id, so only ids like ours go out.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const safe = (value: unknown): string | undefined =>
  typeof value === 'string' && word.test(value) ? value : undefined;

/**
 * A copy of an error with no message. The stack keeps only the lines after the
 * message, so that text inside a message cannot pose as a line of code.
 */
function withoutMessage(error: unknown): Error {
  const copy = new Error('');

  if (!(error instanceof Error)) {
    copy.name = 'NonError';
    copy.stack = copy.name;
    return copy;
  }

  const { message, stack = '' } = error;
  const start = stack.indexOf(message);
  const frames =
    start < 0
      ? []
      : stack
          .slice(start + message.length)
          .split('\n')
          .filter((line) => line.startsWith('    at '));

  copy.name = safe(error.name) ?? 'Error';
  copy.stack = [copy.name, ...frames].join('\n');

  return copy;
}

/** The last word before sending: everything not listed here is left out. */
function scrub(event: ErrorEvent): ErrorEvent {
  const values = event.exception?.values ?? [];

  return {
    type: undefined,
    ...(event.event_id && { event_id: event.event_id }),
    ...(event.timestamp && { timestamp: event.timestamp }),
    ...(event.level && { level: event.level }),
    ...(event.platform && { platform: event.platform }),
    ...(event.environment && { environment: event.environment }),
    ...(event.sdk && { sdk: event.sdk }),
    ...(event.tags && { tags: event.tags }),
    exception: {
      values: values.map((value) => ({
        type: value.type ?? 'Error',
        stacktrace: {
          frames: (value.stacktrace?.frames ?? []).map((frame) => ({
            // From the project down: a home directory holds a person's name.
            ...(frame.filename && {
              filename: frame.filename.replace(
                /^.*?\/(?=(?:apps|packages|node_modules)\/)/,
                '',
              ),
            }),
            ...(frame.function && { function: frame.function }),
            ...(frame.lineno && { lineno: frame.lineno }),
            ...(frame.colno && { colno: frame.colno }),
            in_app: frame.in_app ?? false,
          })),
        },
      })),
    },
  };
}

function errorTracking(dsn: string, service: string, environment: string) {
  const client = new NodeClient({
    dsn,
    environment,
    // No integrations: they collect requests, console lines and URLs.
    integrations: [],
    stackParser: defaultStackParser,
    transport: makeNodeTransport,
    beforeSend: scrub,
  });
  client.init();
  const sent = new Map<string, number>();

  return {
    report(error: unknown, context: ReportContext) {
      const cause = (error as { cause?: unknown } | null)?.cause;
      const code = (value: unknown) =>
        safe((value as { code?: unknown } | null | undefined)?.code) ??
        // PostgreSQL's codes start with a digit.
        /^[0-9A-Z]{5}$/.exec(
          String((value as { code?: unknown } | null | undefined)?.code),
        )?.[0];
      const copy = withoutMessage(error);
      const found = code(error) ?? code(cause);
      // A failing connection repeats itself many times a second.
      const key = [
        ...(copy.stack?.split('\n', 6) ?? []),
        found,
        context.route,
        context.eventType,
      ].join();

      if (Date.now() - (sent.get(key) ?? 0) < repeatAfterMilliseconds) return;
      if (sent.size >= 1000) sent.clear();
      sent.set(key, Date.now());

      const scope = new Scope();
      const { correlationId, ...tags } = context;

      scope.setTags({
        service,
        ...tags,
        ...(correlationId && uuid.test(correlationId) && { correlationId }),
        ...(found && { code: found }),
      });
      client.captureException(copy, {}, scope);
    },
    flush: async () => {
      await client.flush(flushTimeoutMilliseconds);
    },
  };
}

function tracing(service: string, environment: string) {
  // The exporter reads the endpoint and headers from the OTEL_* variables.
  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      'service.name': `relaygrid-${service}`,
      'deployment.environment.name': environment,
    }),
    spanProcessors: [
      new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }),
    ],
  });
  const tracer = provider.getTracer('relaygrid');

  return {
    startSpan(name: string, attributes: Attributes, kind: SpanKind): Span {
      const span = tracer.startSpan(name, { kind, attributes });

      return {
        end({ status, failed } = {}) {
          if (status !== undefined) {
            span.setAttribute('http.response.status_code', status);
          }

          if (failed) {
            span.setStatus({ code: SpanStatusCode.ERROR });
          }

          span.end();
        },
      };
    },
    // The exporter waits far longer on a collector that does not answer, and
    // shutting down or crashing must not.
    flush: () =>
      Promise.race([
        provider.forceFlush().catch(() => undefined),
        new Promise<void>((resolve) => {
          setTimeout(resolve, flushTimeoutMilliseconds).unref();
        }),
      ]),
  };
}

function webAddress(name: string, value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : undefined;

  if (url?.protocol !== 'http:' && url?.protocol !== 'https:') {
    throw new Error(`${name} must be an http:// or https:// address`);
  }

  return url;
}

/**
 * Reads `SENTRY_DSN` and `OTEL_EXPORTER_OTLP_ENDPOINT` (or the traces one).
 * Throws on a value that could never work, naming the variable.
 */
export function startTelemetry(
  service: 'api' | 'worker' | 'web',
  env: Readonly<Record<string, string | undefined>> = process.env,
): Telemetry {
  const environment = env['NODE_ENV'] || 'development';
  const dsn = env['SENTRY_DSN'];
  const endpoint =
    env['OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'] ||
    env['OTEL_EXPORTER_OTLP_ENDPOINT'];

  if (dsn) {
    const { username, pathname } = webAddress('SENTRY_DSN', dsn);

    // Sentry would only print a line and drop every report.
    if (!username || !/\/\d+$/.test(pathname)) {
      throw new Error(
        'SENTRY_DSN is missing its key or project (https://key@host/id)',
      );
    }
  }

  if (endpoint) {
    webAddress('OTEL_EXPORTER_OTLP_ENDPOINT', endpoint);
  }

  const errors = dsn ? errorTracking(dsn, service, environment) : undefined;
  const traces = endpoint ? tracing(service, environment) : undefined;

  return {
    enabled: Boolean(errors || traces),
    report: (error, context = {}) => errors?.report(error, context),
    startSpan: (name, attributes = {}, kind = SpanKind.SERVER) =>
      traces?.startSpan(name, attributes, kind) ?? { end: () => undefined },
    async flush() {
      await Promise.all([errors?.flush(), traces?.flush()]);
    },
  };
}

/**
 * Reports an error that nothing caught, then exits with code 1 as Node would
 * have. Unhandled rejections arrive here too.
 */
export function reportCrashes(
  telemetry: Telemetry,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  // With telemetry off too: Node would print the error with its values.
  process.on('uncaughtException', (error) => {
    console.error(errorText(error));
    telemetry.report(error);
    void telemetry.flush().finally(() => exit(1));
  });
}
