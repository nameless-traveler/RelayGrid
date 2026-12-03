import { describe, expect, it, vi } from 'vitest';

import { evaluateReadiness, type ReadinessCheck } from './readiness.js';

function createLogger() {
  return { warn: vi.fn() };
}

describe('evaluateReadiness', () => {
  it('is ready when there are no checks', async () => {
    const logger = createLogger();

    await expect(evaluateReadiness([], logger)).resolves.toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('is ready when every check resolves', async () => {
    const logger = createLogger();
    const checks: ReadinessCheck[] = [
      { name: 'postgres', check: () => Promise.resolve() },
      { name: 'redis', check: () => Promise.resolve() },
    ];

    await expect(evaluateReadiness(checks, logger)).resolves.toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('is not ready and logs each failing check by name', async () => {
    const logger = createLogger();
    const failure = new Error('connection refused');
    const checks: ReadinessCheck[] = [
      { name: 'postgres', check: () => Promise.reject(failure) },
      { name: 'redis', check: () => Promise.resolve() },
    ];

    await expect(evaluateReadiness(checks, logger)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { check: 'postgres', err: failure },
      'Readiness check failed',
    );
  });

  it('treats a check that never settles as failed after the timeout', async () => {
    const logger = createLogger();
    const checks: ReadinessCheck[] = [
      { name: 'postgres', check: () => new Promise<void>(() => undefined) },
    ];

    await expect(evaluateReadiness(checks, logger, 10)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      {
        check: 'postgres',
        err: expect.objectContaining({
          message: 'Readiness check timed out after 10ms',
        }),
      },
      'Readiness check failed',
    );
  });

  it('reports a check that throws synchronously as failed', async () => {
    const logger = createLogger();
    const checks: ReadinessCheck[] = [
      {
        name: 'postgres',
        check: () => {
          throw new Error('boom');
        },
      },
    ];

    await expect(evaluateReadiness(checks, logger)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
