import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const visitor = vi.hoisted(() => ({ cookie: '' }));

vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ toString: () => visitor.cookie }),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));

import { fetchCurrentUser, requireUser } from './session';

const user = {
  id: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
  email: 'ada@example.com',
  name: 'Ada',
};

function apiAnswers(status: number, body: unknown = { user }) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  visitor.cookie = 'session=abc; other=1';
  vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('fetchCurrentUser', () => {
  it("sends the visitor's cookies to the API's /v1/me and does not cache the answer", async () => {
    const fetchMock = apiAnswers(200);

    await fetchCurrentUser();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ];
    expect(String(url)).toBe('http://127.0.0.1:4000/v1/me');
    expect(init.headers).toEqual({
      accept: 'application/json',
      cookie: 'session=abc; other=1',
    });
    expect(init.cache).toBe('no-store');
  });

  it('returns the user the API names', async () => {
    apiAnswers(200);

    await expect(fetchCurrentUser()).resolves.toEqual(user);
  });

  it('says "not signed in" without asking the API when there are no cookies', async () => {
    visitor.cookie = '';
    const fetchMock = apiAnswers(200);

    await expect(fetchCurrentUser()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says "not signed in" when the API answers 401', async () => {
    apiAnswers(401, { error: { code: 'unauthenticated' } });

    await expect(fetchCurrentUser()).resolves.toBeNull();
  });

  it.each([403, 500, 502, 503])(
    'does not treat a %s as "not signed in", and does not repeat the body',
    async (status) => {
      apiAnswers(status, { secret: 'body text' });

      const failure = await fetchCurrentUser().catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe(
        `The API answered ${status} to GET /v1/me`,
      );
    },
  );

  it('fails when the API cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fetch failed'))),
    );

    await expect(fetchCurrentUser()).rejects.toThrow('fetch failed');
  });

  it('fails when the answer is not a /v1/me response', async () => {
    apiAnswers(200, { user: { id: 'not-a-uuid' } });

    await expect(fetchCurrentUser()).rejects.toThrow();
  });
});

describe('requireUser', () => {
  it('returns the signed-in user', async () => {
    apiAnswers(200);

    await expect(requireUser()).resolves.toEqual(user);
  });

  it('sends a visitor without a session to the sign-in page', async () => {
    apiAnswers(401, {});

    await expect(requireUser()).rejects.toThrow('redirect:/sign-in');
  });

  it('sends a visitor with a forged cookie to the sign-in page too', async () => {
    visitor.cookie = 'session=forged';
    apiAnswers(401, {});

    await expect(requireUser()).rejects.toThrow('redirect:/sign-in');
  });

  it('does not send the visitor to sign in when the API is failing', async () => {
    apiAnswers(500, {});

    await expect(requireUser()).rejects.toThrow('The API answered 500');
  });
});
