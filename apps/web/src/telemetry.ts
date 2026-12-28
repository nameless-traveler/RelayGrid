import { startTelemetry, type Telemetry } from '@relaygrid/observability';

let telemetry: Telemetry | undefined;

/**
 * Error reports from the web server only: nothing runs in the browser. Traces
 * are left off here, since Next.js's own spans carry whole addresses.
 */
export function startWebTelemetry(
  exit: (code: number) => never = (code) => process.exit(code),
): void {
  try {
    telemetry = startTelemetry('web', {
      ...process.env,
      OTEL_EXPORTER_OTLP_ENDPOINT: '',
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: '',
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    exit(1);
  }
}

/** `route` is the template (`/orgs/[orgSlug]`), never the address. */
export function reportRequestError(
  error: unknown,
  method: string,
  route: string,
): void {
  telemetry?.report(error, { method, route });
}
