import { describe, expect, it } from 'vitest';

import { register } from './instrumentation';

const valid = { NEXT_PUBLIC_API_BASE_URL: 'http://localhost:4000' };

describe('register', () => {
  it('accepts a valid configuration on the Node.js runtime', async () => {
    await expect(
      register({ ...valid, NEXT_RUNTIME: 'nodejs' }),
    ).resolves.toBeUndefined();
  });

  it('fails startup when the configuration is invalid on the Node.js runtime', async () => {
    await expect(register({ NEXT_RUNTIME: 'nodejs' })).rejects.toThrow(
      'NEXT_PUBLIC_API_BASE_URL',
    );
  });

  it('does not validate during the production build', async () => {
    await expect(
      register({
        NEXT_PHASE: 'phase-production-build',
        NEXT_RUNTIME: 'nodejs',
      }),
    ).resolves.toBeUndefined();
  });

  it('does not validate on the edge runtime', async () => {
    await expect(register({ NEXT_RUNTIME: 'edge' })).resolves.toBeUndefined();
  });
});
