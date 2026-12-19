import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const visitor = vi.hoisted(() => ({ cookie: '' }));

vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ toString: () => visitor.cookie }),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  notFound: () => {
    throw new Error('not-found');
  },
}));

import { fetchWorkstream, fetchWorkstreamPage } from './workstreams';

const workstream = {
  id: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
  initiativeId: '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77',
  name: 'Customs',
  ownerUserId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function apiAnswers(status: number, body: unknown) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const calledUrl = (fetchMock: ReturnType<typeof apiAnswers>) =>
  String((fetchMock.mock.calls[0] as unknown as [URL])[0]);

beforeEach(() => {
  visitor.cookie = 'session=abc';
  vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('fetchWorkstreamPage', () => {
  it('reads the first page of the initiative’s workstreams, with slug and id encoded', async () => {
    const fetchMock = apiAnswers(200, { items: [workstream], nextCursor: 'n' });

    expect(await fetchWorkstreamPage('a b', 'x/y')).toEqual({
      items: [workstream],
      nextCursor: 'n',
    });
    expect(calledUrl(fetchMock)).toBe(
      'http://127.0.0.1:4000/v1/orgs/a%20b/initiatives/x%2Fy/workstreams',
    );
  });

  it('sends the cursor, encoded', async () => {
    const fetchMock = apiAnswers(200, { items: [], nextCursor: null });

    await fetchWorkstreamPage('acme', 'i1', 'c+1/=');

    expect(calledUrl(fetchMock)).toBe(
      'http://127.0.0.1:4000/v1/orgs/acme/initiatives/i1/workstreams?cursor=c%2B1%2F%3D',
    );
  });

  it('sends a visitor with no cookie, or a refused session, to sign-in', async () => {
    visitor.cookie = '';
    await expect(fetchWorkstreamPage('acme', 'i1')).rejects.toThrow(
      'redirect:/sign-in',
    );

    visitor.cookie = 'session=gone';
    apiAnswers(401, { error: { code: 'unauthorized' } });
    await expect(fetchWorkstreamPage('acme', 'i1')).rejects.toThrow(
      'redirect:/sign-in',
    );
  });

  it('shows the not-found page for an initiative the visitor cannot see and for a refused cursor', async () => {
    for (const status of [404, 400]) {
      apiAnswers(status, { error: { code: 'x' } });
      await expect(fetchWorkstreamPage('acme', 'i1')).rejects.toThrow(
        'not-found',
      );
    }
  });

  it('throws on any other answer, and on a body that is not a page', async () => {
    apiAnswers(503, { error: { code: 'unavailable' } });
    await expect(fetchWorkstreamPage('acme', 'i1')).rejects.toThrow(
      'The API answered 503',
    );

    apiAnswers(200, { items: 'no' });
    await expect(fetchWorkstreamPage('acme', 'i1')).rejects.toThrow();
  });
});

describe('fetchWorkstream', () => {
  it('returns the workstream, asking for it under its initiative with every part encoded', async () => {
    const fetchMock = apiAnswers(200, { workstream });

    expect(await fetchWorkstream('a b', 'x/y', 'w/1')).toEqual(workstream);
    expect(calledUrl(fetchMock)).toBe(
      'http://127.0.0.1:4000/v1/orgs/a%20b/initiatives/x%2Fy/workstreams/w%2F1',
    );
  });

  it('sends a visitor with no cookie, or a refused session, to sign-in', async () => {
    visitor.cookie = '';
    await expect(fetchWorkstream('acme', 'i1', 'w1')).rejects.toThrow(
      'redirect:/sign-in',
    );

    visitor.cookie = 'session=gone';
    apiAnswers(401, { error: { code: 'unauthorized' } });
    await expect(fetchWorkstream('acme', 'i1', 'w1')).rejects.toThrow(
      'redirect:/sign-in',
    );
  });

  it('shows the not-found page when the API says 404', async () => {
    apiAnswers(404, { error: { code: 'not_found' } });
    await expect(fetchWorkstream('acme', 'i1', 'w1')).rejects.toThrow(
      'not-found',
    );
  });

  it('throws on any other answer, and on a body that is not a workstream', async () => {
    apiAnswers(500, { error: { code: 'internal' } });
    await expect(fetchWorkstream('acme', 'i1', 'w1')).rejects.toThrow(
      'The API answered 500',
    );

    apiAnswers(200, { workstream: 'no' });
    await expect(fetchWorkstream('acme', 'i1', 'w1')).rejects.toThrow();
  });
});
