export interface ReadinessCheck {
  /** Short, stable name used in logs only. It is never sent to callers. */
  readonly name: string;
  /** Resolves when the dependency is usable and rejects otherwise. */
  readonly check: () => Promise<void>;
}

export interface ReadinessLogger {
  warn(details: object, message: string): void;
}

export const defaultReadinessTimeoutMs = 2_000;

function withTimeout(
  operation: Promise<void>,
  timeoutMs: number,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Readiness check timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  return Promise.race([operation, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * Runs every check in parallel and reports whether all of them passed.
 * Failures are logged with the check name and error, but never returned, so a
 * health endpoint can answer without disclosing infrastructure details.
 */
export async function evaluateReadiness(
  checks: readonly ReadinessCheck[],
  logger: ReadinessLogger,
  timeoutMs: number = defaultReadinessTimeoutMs,
): Promise<boolean> {
  const results = await Promise.allSettled(
    checks.map(async ({ check }) => withTimeout(check(), timeoutMs)),
  );
  let ready = true;

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      ready = false;
      logger.warn(
        { check: checks[index]?.name, err: result.reason },
        'Readiness check failed',
      );
    }
  });

  return ready;
}
