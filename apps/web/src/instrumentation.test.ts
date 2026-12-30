import { afterEach, describe, expect, it, vi } from 'vitest';

import { register } from './instrumentation';
import { checkStartupEnvironment } from './startup';

vi.mock('./startup', () => ({ checkStartupEnvironment: vi.fn() }));

describe('register', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('checks the environment on the Node.js runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');

    await register();

    expect(checkStartupEnvironment).toHaveBeenCalledOnce();
  });

  it('keeps query strings out of the server\u2019s error output', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    const before = console.error;
    const write = vi.fn();
    console.error = write;

    try {
      await register();
      console.error('Failed to proxy http://api/verify?token=abc');
    } finally {
      console.error = before;
    }

    expect(write).toHaveBeenCalledWith('Failed to proxy http://api/verify');
  });

  it('does nothing on the edge runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');

    await register();

    expect(checkStartupEnvironment).not.toHaveBeenCalled();
  });
});
