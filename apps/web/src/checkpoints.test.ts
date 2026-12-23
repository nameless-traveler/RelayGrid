import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ toString: () => 'session=abc' }),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  notFound: () => {
    throw new Error('not-found');
  },
}));

import {
  fetchCheckpoint,
  fetchCheckpointPage,
  fetchDependencyPage,
} from './checkpoints';

function apiAnswers(status: number, body: unknown = {}) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const calledUrl = (fetchMock: ReturnType<typeof apiAnswers>) =>
  String((fetchMock.mock.calls[0] as unknown as [URL])[0]);
const empty = { items: [], nextCursor: null };

beforeEach(() => {
  vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('checkpoint reads', () => {
  it('reads a page of checkpoints and of dependencies, with ids and cursor encoded', async () => {
    const list = apiAnswers(200, empty);

    expect(await fetchCheckpointPage('a b', 'i/1', 'w', 'c=')).toEqual(empty);
    expect(calledUrl(list)).toBe(
      'http://127.0.0.1:4000/v1/orgs/a%20b/initiatives/i%2F1/workstreams/w/checkpoints?cursor=c%3D',
    );

    const edges = apiAnswers(200, empty);

    expect(await fetchDependencyPage('acme', 'c1')).toEqual(empty);
    expect(calledUrl(edges)).toBe(
      'http://127.0.0.1:4000/v1/orgs/acme/checkpoints/c1/dependencies',
    );
  });

  it.each([
    [401, 'redirect:/sign-in'],
    [404, 'not-found'],
    [400, 'not-found'],
    [500, 'The API answered 500 to GET /v1/orgs/:slug/checkpoints/:id'],
  ])('turns a %s into the page the visitor gets', async (status, message) => {
    apiAnswers(status);

    await expect(fetchCheckpoint('acme', 'c1')).rejects.toThrow(message);
  });
});
