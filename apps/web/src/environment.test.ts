import { describe, expect, it } from 'vitest';

import { loadWebConfiguration } from './environment.js';

describe('loadWebConfiguration', () => {
  it('accepts an absolute API URL', () => {
    expect(
      loadWebConfiguration({
        NEXT_PUBLIC_API_BASE_URL: 'http://localhost:4000',
      }),
    ).toEqual({ NEXT_PUBLIC_API_BASE_URL: 'http://localhost:4000' });
  });

  it('rejects a malformed API URL', () => {
    expect(() =>
      loadWebConfiguration({ NEXT_PUBLIC_API_BASE_URL: 'not-a-url' }),
    ).toThrow('NEXT_PUBLIC_API_BASE_URL');
  });
});
