import { describe, expect, it, vi } from 'vitest';

import { redactConsoleErrors } from './log-redaction';

describe('redactConsoleErrors', () => {
  it('takes query strings out of what is written', () => {
    const write = vi.fn();
    const target = { error: write };

    redactConsoleErrors(target);
    // As Next.js reports an API it cannot reach.
    target.error(
      'Failed to proxy http://api:4000/api/auth/magic-link/verify?token=abc',
      Object.assign(new Error('connect ECONNREFUSED'), {
        input: '/verify?token=abc',
      }),
    );

    expect(write).toHaveBeenCalledOnce();
    const [first, second] = write.mock.calls[0]! as [string, Error];
    expect(first).toBe(
      'Failed to proxy http://api:4000/api/auth/magic-link/verify',
    );
    expect(second.message).toBe('connect ECONNREFUSED');
    expect(second).toMatchObject({ input: '/verify' });
  });
});
