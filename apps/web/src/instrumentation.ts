import type { Instrumentation } from 'next';

/**
 * Next.js calls this once when the server starts, on the Node.js runtime and on
 * the edge runtime. The check needs Node.js, so it is imported only there;
 * Next.js drops the branch from the edge build.
 *
 * No `.js` suffix on the import: Next.js bundles this file, and its bundler does
 * not map `.js` imports to `.ts` sources like the Node.js apps' compiler does.
 */
export async function register(): Promise<void> {
  if (process.env['NEXT_RUNTIME'] === 'nodejs') {
    const { redactConsoleErrors } = await import('./log-redaction');

    redactConsoleErrors();

    const { checkStartupEnvironment } = await import('./startup');

    checkStartupEnvironment();

    const { startWebTelemetry } = await import('./telemetry');

    startWebTelemetry();
  }
}

/** Next.js calls this for an error while rendering or handling a request. */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  if (process.env['NEXT_RUNTIME'] === 'nodejs') {
    const { reportRequestError } = await import('./telemetry');

    reportRequestError(error, request.method, context.routePath);
  }
};
