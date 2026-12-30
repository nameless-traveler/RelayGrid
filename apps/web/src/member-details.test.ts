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

import { fetchMember } from './member-details';

const details = {
  member: {
    userId: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
    name: 'Ada',
    email: 'ada@example.com',
    role: 'viewer',
  },
  assignableRoles: [],
  removable: true,
  unfinishedWork: {
    initiatives: 0,
    workstreams: 0,
    checkpoints: 0,
    readinessChecks: 0,
    decisions: 0,
    invitations: 0,
  },
};

function answers(status: number, body: unknown = {}) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );
  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
}

beforeEach(() => {
  visitor.cookie = 'session=abc';
  vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('fetchMember', () => {
  it('reads the member by their id', async () => {
    const fetchMock = answers(200, details);

    expect(await fetchMember('a b', 'u/1')).toEqual(details);
    expect(String((fetchMock.mock.calls[0] as unknown as [URL])[0])).toBe(
      'http://127.0.0.1:4000/v1/orgs/a%20b/members/u%2F1',
    );
  });

  it.each([
    [401, 'redirect:/sign-in'],
    [403, 'not-found'],
    [404, 'not-found'],
    [500, 'The API answered 500'],
  ])('turns %i into %s', async (status, message) => {
    answers(status);

    await expect(fetchMember('acme', `u${status}`)).rejects.toThrow(message);
  });

  it('sends a visitor without cookies to sign in', async () => {
    visitor.cookie = '';

    await expect(fetchMember('acme', 'u')).rejects.toThrow('redirect:/sign-in');
  });
});
