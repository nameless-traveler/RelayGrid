import type { Logger, Telemetry } from '@relaygrid/observability';
import type { FastifyInstance } from 'fastify';

/**
 * Longer than the slowest request (a 20 s virus scan), and shorter than the
 * 30 s after which hosts usually kill a process that was told to stop.
 */
export const shutdownDeadlineMs = 25_000;

export interface StopOptions {
  readonly logger: Logger;
  readonly telemetry: Pick<Telemetry, 'flush'>;
  readonly deadlineMs?: number;
  /** Where signals arrive and how to give up; tests replace both. */
  readonly signals?: Pick<NodeJS.EventEmitter, 'once'>;
  readonly exit?: (code: number) => void;
}

/**
 * On `SIGTERM` or `SIGINT`: takes no new connections, answers the requests in
 * hand, closes what the server holds, and lets the process end. A second
 * signal of the same kind ends it at once.
 */
export function stopOnSignals(
  server: Pick<FastifyInstance, 'close' | 'server'>,
  {
    logger,
    telemetry,
    deadlineMs = shutdownDeadlineMs,
    signals = process,
    exit = (code) => process.exit(code),
  }: StopOptions,
): void {
  let stopping = false;

  async function stop() {
    // `close` waits for every connection, and one that had a request in hand
    // stays open, idle, for as long as keep-alive lasts.
    const sweep = setInterval(() => server.server.closeIdleConnections(), 100);

    try {
      await server.close();
    } finally {
      clearInterval(sweep);
    }

    await telemetry.flush();
  }

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    signals.once(signal, () => {
      if (stopping) return;
      stopping = true;
      logger.info({ signal }, 'Stopping');
      // Unreferenced: it fires only if something else keeps the process alive.
      setTimeout(() => {
        logger.error('Did not stop in time');
        exit(1);
      }, deadlineMs).unref();
      stop().catch((error: unknown) => {
        logger.error(error, 'Could not stop cleanly');
        exit(1);
      });
    });
  }
}
