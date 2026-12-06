import type { EnvironmentValues } from '@relaygrid/config';

/**
 * Next.js calls this once when the server starts. Validate the configuration
 * here so a misconfigured web app fails at startup, like the API and worker,
 * instead of on the first request. It is skipped during `next build` (which
 * needs no runtime settings) and on the edge runtime.
 */
export async function register(
  environment: EnvironmentValues = process.env,
): Promise<void> {
  if (environment['NEXT_RUNTIME'] !== 'nodejs') {
    return;
  }
  if (environment['NEXT_PHASE'] === 'phase-production-build') {
    return;
  }

  // No `.js` suffix here: Next.js bundles this file, and its bundler does not
  // map `.js` imports to `.ts` sources like the Node.js apps' compiler does.
  const { loadWebConfiguration } = await import('./environment');
  loadWebConfiguration(environment);
}
