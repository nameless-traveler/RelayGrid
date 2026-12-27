import type { EnvironmentValues } from '@relaygrid/config';

import { loadWebConfiguration } from './environment';

/**
 * Checks the configuration when the server starts and, when it is invalid,
 * prints why and exits with a non-zero code, as the API and worker do. Without
 * the exit, Next.js keeps serving and answers every request, including the
 * health routes, with a 500.
 *
 * It does nothing during `next build`, which needs no runtime settings.
 *
 * Node.js only: it lives apart from `instrumentation.ts` so the Edge compile of
 * that file never sees `process.exit`. `exit` is a parameter so tests can
 * observe it.
 */
export function checkStartupEnvironment(
  environment: EnvironmentValues = process.env,
  exit: (code: number) => never = (code) => process.exit(code),
): void {
  if (environment['NEXT_PHASE'] === 'phase-production-build') {
    return;
  }

  try {
    if (!loadWebConfiguration(environment).STORAGE_ORIGIN) {
      console.warn(
        'STORAGE_ORIGIN is not set: the browser will block file uploads.',
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    exit(1);
  }
}
