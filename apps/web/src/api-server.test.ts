import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const visitor = vi.hoisted(() => ({ cookie: '' }));

vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ toString: () => visitor.cookie }),
}));

import { getFromApi, postToApi } from './api-server';

function apiAnswers(status: number) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response('{}', { status })),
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

describe('getFromApi', () => {
  it("sends the visitor's cookies to the API path and does not cache the answer", async () => {
    const fetchMock = apiAnswers(200);

    await getFromApi('/v1/orgs');

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ];
    expect(String(url)).toBe('http://127.0.0.1:4000/v1/orgs');
    expect(init.headers).toEqual({
      accept: 'application/json',
      cookie: 'session=abc; other=1',
    });
    expect(init.cache).toBe('no-store');
  });

  it("hands back the API's answer whatever its status", async () => {
    apiAnswers(404);

    expect((await getFromApi('/v1/orgs/nope'))?.status).toBe(404);
  });

  it('does not ask the API for a visitor without cookies', async () => {
    visitor.cookie = '';
    const fetchMock = apiAnswers(200);

    expect(await getFromApi('/v1/orgs')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('postToApi', () => {
  it("posts JSON with the visitor's cookies, and nothing without any", async () => {
    const fetchMock = apiAnswers(200);

    await postToApi('/v1/invitations/lookup', { token: 'x' });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ];
    expect(String(url)).toBe('http://127.0.0.1:4000/v1/invitations/lookup');
    expect(init).toMatchObject({
      method: 'POST',
      body: '{"token":"x"}',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        cookie: 'session=abc; other=1',
      },
    });

    visitor.cookie = '';
    expect(await postToApi('/v1/invitations/lookup', {})).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
