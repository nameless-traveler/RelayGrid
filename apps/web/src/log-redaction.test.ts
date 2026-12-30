import { describe, expect, it, vi } from 'vitest';

import { redactConsole } from './log-redaction';

describe('redactConsole', () => {
  it.each(['error', 'warn', 'log', 'info'] as const)(
    'covers console.%s',
    (name) => {
      const write = vi.fn();
      const target = {
        error: vi.fn(),
        warn: vi.fn(),
        log: vi.fn(),
        info: vi.fn(),
        [name]: write,
      };

      redactConsole(target);
      target[name]('GET /sign-in?token=abc');

      expect(write).toHaveBeenCalledWith('GET /sign-in');
    },
  );

  it('takes query strings and database values out of what is written', () => {
    const write = vi.fn();
    const target = { error: write, warn: vi.fn(), log: vi.fn(), info: vi.fn() };

    redactConsole(target);
    // As Next.js reports an API it cannot reach.
    target.error(
      'Failed to proxy http://api:4000/api/auth/magic-link/verify?token=abc',
      Object.assign(new Error('connect ECONNREFUSED'), {
        input: '/verify?token=abc',
      }),
    );

    expect(write).toHaveBeenCalledOnce();
    const [first, second] = write.mock.calls[0]! as [string, string];
    expect(first).toBe(
      'Failed to proxy http://api:4000/api/auth/magic-link/verify',
    );
    expect(second).toContain('connect ECONNREFUSED');
    expect(second).not.toContain('token');
  });
});
