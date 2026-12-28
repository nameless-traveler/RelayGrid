import { describe, expect, it, vi } from 'vitest';

import { checkStartupEnvironment } from './startup';

const valid = { API_INTERNAL_URL: 'http://localhost:4000' };

/** An `exit` that records the code and stops the function like a real exit. */
function failingExit() {
  const exit = vi.fn((code: number): never => {
    throw new Error(`exit ${code}`);
  });

  return exit;
}

describe('checkStartupEnvironment', () => {
  it('accepts a valid configuration', () => {
    const exit = failingExit();

    expect(() => checkStartupEnvironment(valid, exit)).not.toThrow();
    expect(exit).not.toHaveBeenCalled();
  });

  it('prints why and exits with code 1 when the configuration is invalid', () => {
    const exit = failingExit();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => checkStartupEnvironment({}, exit)).toThrow('exit 1');

    expect(exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('API_INTERNAL_URL'),
    );
    log.mockRestore();
  });

  it('does not validate during the production build', () => {
    const exit = failingExit();

    expect(() =>
      checkStartupEnvironment({ NEXT_PHASE: 'phase-production-build' }, exit),
    ).not.toThrow();
    expect(exit).not.toHaveBeenCalled();
  });

  it('warns that uploads will be blocked without a storage origin', () => {
    const exit = failingExit();
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    checkStartupEnvironment({ API_INTERNAL_URL: 'http://api' }, exit);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('STORAGE_ORIGIN'));

    log.mockClear();
    checkStartupEnvironment(
      { API_INTERNAL_URL: 'http://api', STORAGE_ORIGIN: 'http://files' },
      exit,
    );
    expect(log).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
