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

import {
  cursorFromSearch,
  fetchInitiative,
  fetchInitiativePage,
} from './initiatives';

const initiative = {
  id: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
  name: 'Dock upgrade',
  status: 'active',
  startDate: '2026-01-05',
  dueDate: null,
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

function calledUrl(fetchMock: ReturnType<typeof apiAnswers>) {
  return String((fetchMock.mock.calls[0] as unknown as [URL])[0]);
}

beforeEach(() => {
  visitor.cookie = 'session=abc';
  vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('cursorFromSearch', () => {
  it('is the cursor in the address, and none for the first page', () => {
    expect(cursorFromSearch('abc')).toBe('abc');
    expect(cursorFromSearch(undefined)).toBeUndefined();
    expect(cursorFromSearch('')).toBeUndefined();
  });

  it('takes the first of a repeated parameter', () => {
    expect(cursorFromSearch(['one', 'two'])).toBe('one');
    expect(cursorFromSearch([])).toBeUndefined();
  });

  it('drops a value longer than the API accepts, instead of sending it', () => {
    expect(cursorFromSearch('x'.repeat(512))).toBe('x'.repeat(512));
    expect(cursorFromSearch('x'.repeat(513))).toBeUndefined();
  });
});

describe('fetchInitiativePage', () => {
  it('returns the page the API gives, from the first page of GET /v1/orgs/:slug/initiatives', async () => {
    const fetchMock = apiAnswers(200, {
      items: [initiative],
      nextCursor: 'next',
    });

    expect(await fetchInitiativePage('acme')).toEqual({
      items: [initiative],
      nextCursor: 'next',
    });
    expect(calledUrl(fetchMock)).toBe(
      'http://127.0.0.1:4000/v1/orgs/acme/initiatives',
    );
  });

  it('sends the cursor, encoded, and the slug, encoded', async () => {
    const fetchMock = apiAnswers(200, { items: [], nextCursor: null });

    await fetchInitiativePage('a b', 'c+d/e=');

    expect(calledUrl(fetchMock)).toBe(
      'http://127.0.0.1:4000/v1/orgs/a%20b/initiatives?cursor=c%2Bd%2Fe%3D',
    );
  });

  it('sends a visitor with no cookie, or a refused session, to sign-in', async () => {
    visitor.cookie = '';
    await expect(fetchInitiativePage('acme')).rejects.toThrow(
      'redirect:/sign-in',
    );

    visitor.cookie = 'session=gone';
    apiAnswers(401, { error: { code: 'unauthorized' } });
    await expect(fetchInitiativePage('acme')).rejects.toThrow(
      'redirect:/sign-in',
    );
  });

  it('shows the not-found page for an organization the visitor is not in and for a cursor the API refuses', async () => {
    apiAnswers(404, { error: { code: 'not_found' } });
    await expect(fetchInitiativePage('acme')).rejects.toThrow('not-found');

    apiAnswers(400, { error: { code: 'invalid_cursor' } });
    await expect(fetchInitiativePage('acme', 'junk')).rejects.toThrow(
      'not-found',
    );
  });

  it('throws on any other answer, so the error page shows, and on a body that is not a page', async () => {
    apiAnswers(503, { error: { code: 'unavailable' } });
    await expect(fetchInitiativePage('acme')).rejects.toThrow(
      'The API answered 503',
    );

    apiAnswers(200, { items: 'no' });
    await expect(fetchInitiativePage('acme')).rejects.toThrow();
  });
});

describe('fetchInitiative', () => {
  it('returns the initiative GET /v1/orgs/:slug/initiatives/:id gives', async () => {
    const fetchMock = apiAnswers(200, { initiative });

    expect(await fetchInitiative('acme', initiative.id)).toEqual(initiative);
    expect(calledUrl(fetchMock)).toBe(
      `http://127.0.0.1:4000/v1/orgs/acme/initiatives/${initiative.id}`,
    );
  });

  it('encodes the slug and the id', async () => {
    const fetchMock = apiAnswers(200, { initiative });

    await fetchInitiative('a b', 'x/y');

    expect(calledUrl(fetchMock)).toBe(
      'http://127.0.0.1:4000/v1/orgs/a%20b/initiatives/x%2Fy',
    );
  });

  it('sends a visitor with no cookie, or a refused session, to sign-in', async () => {
    visitor.cookie = '';
    await expect(fetchInitiative('acme', initiative.id)).rejects.toThrow(
      'redirect:/sign-in',
    );

    visitor.cookie = 'session=gone';
    apiAnswers(401, { error: { code: 'unauthorized' } });
    await expect(fetchInitiative('acme', initiative.id)).rejects.toThrow(
      'redirect:/sign-in',
    );
  });

  it('shows the not-found page for an initiative or organization the visitor cannot see', async () => {
    apiAnswers(404, { error: { code: 'not_found' } });
    await expect(fetchInitiative('acme', initiative.id)).rejects.toThrow(
      'not-found',
    );
  });

  it('throws on any other answer, and on a body that is not an initiative', async () => {
    apiAnswers(503, { error: { code: 'unavailable' } });
    await expect(fetchInitiative('acme', initiative.id)).rejects.toThrow(
      'The API answered 503',
    );

    apiAnswers(200, { initiative: 'no' });
    await expect(fetchInitiative('acme', initiative.id)).rejects.toThrow();
  });
});
