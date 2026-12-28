import { describe, expect, it } from 'vitest';

import { loadWebConfiguration } from './environment.js';

describe('loadWebConfiguration', () => {
  it('accepts an absolute API URL', () => {
    expect(
      loadWebConfiguration({
        API_INTERNAL_URL: 'http://localhost:4000',
      }),
    ).toEqual({ API_INTERNAL_URL: 'http://localhost:4000' });
  });

  it('rejects a malformed API URL', () => {
    expect(() =>
      loadWebConfiguration({ API_INTERNAL_URL: 'not-a-url' }),
    ).toThrow('API_INTERNAL_URL');
  });

  it.each(['localhost:4000', 'ftp://api.internal', 'javascript:alert(1)'])(
    'rejects %s, which is not an http or https URL',
    (value) => {
      expect(() => loadWebConfiguration({ API_INTERNAL_URL: value })).toThrow(
        'API_INTERNAL_URL',
      );
    },
  );

  it('accepts an https API URL', () => {
    expect(
      loadWebConfiguration({ API_INTERNAL_URL: 'https://api.internal' }),
    ).toEqual({ API_INTERNAL_URL: 'https://api.internal' });
  });

  it.each(['localhost:9000', 'minio', 'ftp://files'])(
    'rejects %s as the storage origin, naming it',
    (value) => {
      expect(() =>
        loadWebConfiguration({
          API_INTERNAL_URL: 'http://api',
          STORAGE_ORIGIN: value,
        }),
      ).toThrow(/STORAGE_ORIGIN/);
    },
  );
});
