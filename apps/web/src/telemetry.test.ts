import { afterEach, describe, expect, it, vi } from 'vitest';

const observability = vi.hoisted(() => ({ startTelemetry: vi.fn() }));

vi.mock('@relaygrid/observability', () => observability);

import { reportRequestError, startWebTelemetry } from './telemetry';

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('web telemetry', () => {
  it('reports errors with the route template and starts without traces', () => {
    const report = vi.fn();
    observability.startTelemetry.mockReturnValue({ report });
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'http://collector');

    startWebTelemetry();
    const error = new Error('x');
    reportRequestError(error, 'GET', '/orgs/[orgSlug]');

    expect(observability.startTelemetry).toHaveBeenCalledWith(
      'web',
      expect.objectContaining({
        OTEL_EXPORTER_OTLP_ENDPOINT: '',
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: '',
      }),
    );
    expect(report).toHaveBeenCalledWith(error, {
      method: 'GET',
      route: '/orgs/[orgSlug]',
    });
  });

  it('stops the start on a setting that cannot work', () => {
    observability.startTelemetry.mockImplementation(() => {
      throw new Error('SENTRY_DSN is wrong');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const exit = vi.fn<(code: number) => never>();

    startWebTelemetry(exit);

    expect(log).toHaveBeenCalledWith('SENTRY_DSN is wrong');
    expect(exit).toHaveBeenCalledWith(1);
  });
});
