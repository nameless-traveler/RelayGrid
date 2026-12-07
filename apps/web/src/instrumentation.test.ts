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

  it('does nothing on the edge runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');

    await register();

    expect(checkStartupEnvironment).not.toHaveBeenCalled();
  });
});
