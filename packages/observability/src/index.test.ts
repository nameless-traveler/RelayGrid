import { describe, expect, it } from 'vitest';

import { createLogger, withCorrelationId } from './index.js';

describe('structured logging', () => {
  it('binds the service, supplied context, and correlation ID', () => {
    const logger = createLogger({
      bindings: { environment: 'test' },
      level: 'silent',
      service: 'api',
    });
    const correlatedLogger = withCorrelationId(logger, 'test-correlation-id');
    const defaultedLogger = createLogger({ service: 'worker' });

    expect(logger.bindings()).toMatchObject({
      environment: 'test',
      service: 'api',
    });
    expect(correlatedLogger.bindings()).toMatchObject({
      correlationId: 'test-correlation-id',
      environment: 'test',
      service: 'api',
    });
    expect(defaultedLogger.bindings()).toMatchObject({ service: 'worker' });
    expect(defaultedLogger.level).toBe('info');
  });
});
