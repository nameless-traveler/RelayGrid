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
  fetchFormerNames,
  fetchMembers,
  memberChoices,
  memberName,
  ownerNamesOf,
} from './members';

const ada = {
  userId: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
  name: 'Ada',
  email: 'ada@example.com',
  role: 'owner',
};
const bob = {
  userId: '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77',
  name: '  ',
  email: 'bob@example.com',
  role: 'contributor',
};

function pages(...bodies: Array<{ status?: number; body: unknown }>) {
  const fetchMock = vi.fn();

  for (const { status = 200, body } of bodies) {
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status })),
    );
  }

  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
}

const calledUrls = (fetchMock: ReturnType<typeof pages>) =>
  fetchMock.mock.calls.map((call) => String((call as unknown as [URL])[0]));

beforeEach(() => {
  visitor.cookie = 'session=abc';
  vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('memberName', () => {
  it('is the name, or the email of a member who has none', () => {
    expect(memberName(ada as never)).toBe('Ada');
    expect(memberName(bob as never)).toBe('bob@example.com');
  });
});

describe('ownerNamesOf', () => {
  it('maps each user id to the name shown for them', () => {
    expect(ownerNamesOf([ada, bob] as never[])).toEqual({
      [ada.userId]: 'Ada',
      [bob.userId]: 'bob@example.com',
    });
    expect(ownerNamesOf([])).toEqual({});
  });
});

describe('fetchMembers', () => {
  it('reads the first page of GET /v1/orgs/:slug/members, 100 at a time', async () => {
    const fetchMock = pages({ body: { items: [ada], nextCursor: null } });

    expect(await fetchMembers('acme')).toEqual([ada]);
    expect(calledUrls(fetchMock)).toEqual([
      'http://127.0.0.1:4000/v1/orgs/acme/members?limit=100',
    ]);
  });

  it('follows the cursor to the end, encoding it and the slug', async () => {
    const fetchMock = pages(
      { body: { items: [ada], nextCursor: 'c+1/=' } },
      { body: { items: [bob], nextCursor: null } },
    );

    expect(await fetchMembers('a b')).toEqual([ada, bob]);
    expect(calledUrls(fetchMock)).toEqual([
      'http://127.0.0.1:4000/v1/orgs/a%20b/members?limit=100',
      'http://127.0.0.1:4000/v1/orgs/a%20b/members?limit=100&cursor=c%2B1%2F%3D',
    ]);
  });

  it('stops after ten pages, so a huge organization cannot hold the page up', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ items: [ada], nextCursor: 'more' }), {
          status: 200,
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    expect(await fetchMembers('acme')).toHaveLength(10);
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it('sends a visitor with no cookie, or a refused session, to sign-in', async () => {
    visitor.cookie = '';
    await expect(fetchMembers('acme')).rejects.toThrow('redirect:/sign-in');

    visitor.cookie = 'session=gone';
    pages({ status: 401, body: { error: { code: 'unauthorized' } } });
    await expect(fetchMembers('acme')).rejects.toThrow('redirect:/sign-in');
  });

  it('shows the not-found page when the organization is not the visitor’s', async () => {
    pages({ status: 404, body: { error: { code: 'not_found' } } });
    await expect(fetchMembers('acme')).rejects.toThrow('not-found');
  });

  it('throws on any other answer, and on a body that is not a page', async () => {
    pages({ status: 403, body: { error: { code: 'forbidden' } } });
    await expect(fetchMembers('acme')).rejects.toThrow('The API answered 403');

    pages({ body: { items: 'no' } });
    await expect(fetchMembers('acme')).rejects.toThrow();
  });
});

const gone = '7c1e9a52-4d10-4a55-bf0e-2a6f6b1f9d33';

describe('former members', () => {
  it('are named by the API, and marked', async () => {
    const fetchMock = pages(
      {
        body: {
          items: [{ userId: gone, name: 'Cleo' }],
          nextCursor: 'next',
        },
      },
      { body: { items: [], nextCursor: null } },
    );

    expect(await fetchFormerNames('a b')).toEqual({
      [gone]: 'Cleo (former member)',
    });
    expect(calledUrls(fetchMock)).toEqual([
      'http://127.0.0.1:4000/v1/orgs/a%20b/former-members?limit=100',
      'http://127.0.0.1:4000/v1/orgs/a%20b/former-members?limit=100&cursor=next',
    ]);
  });

  it('are not asked for by anyone the API refuses', async () => {
    pages({ status: 403, body: {} });

    await expect(fetchFormerNames('acme')).rejects.toThrow(
      'The API answered 403 to GET /v1/orgs/:slug/former-members',
    );
  });

  const former = { [gone]: 'Cleo (former member)' };
  const listed = [ada] as Parameters<typeof ownerNamesOf>[0];

  it('are among the names that show owners', () => {
    expect(ownerNamesOf(listed, former)).toEqual({
      [ada.userId]: 'Ada',
      [gone]: 'Cleo (former member)',
    });
  });

  it('are offered by a form only where the record still names them', () => {
    const current = { userId: ada.userId, label: 'Ada (ada@example.com)' };

    expect(memberChoices(listed, former, [null, ada.userId])).toEqual([
      current,
    ]);
    expect(memberChoices(listed, former, [gone, 'unknown'])).toEqual([
      current,
      { userId: gone, label: 'Cleo (former member)' },
    ]);
  });
});
