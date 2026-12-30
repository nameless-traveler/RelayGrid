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
  fetchOrganization,
  fetchOrganizations,
  landingPath,
} from './organizations';

const acme = {
  id: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
  name: 'Acme',
  slug: 'acme',
  role: 'owner',
} as const;
const beta = {
  ...acme,
  id: '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77',
  name: 'Beta',
  slug: 'beta',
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

describe('landingPath', () => {
  it('is the organization of a visitor who has exactly one', () => {
    expect(landingPath([acme])).toBe('/orgs/acme');
  });

  it('is nowhere for a visitor with several, who choose from the list', () => {
    expect(landingPath([acme, beta])).toBeNull();
  });

  it('is nowhere for a visitor with no organization', () => {
    expect(landingPath([])).toBeNull();
  });
});

describe('fetchOrganizations', () => {
  it('returns the organizations the API lists, from GET /v1/orgs', async () => {
    const fetchMock = apiAnswers(200, { organizations: [acme, beta] });

    expect(await fetchOrganizations()).toEqual([acme, beta]);
    expect(calledUrl(fetchMock)).toBe('http://127.0.0.1:4000/v1/orgs');
  });

  it('sends a visitor the API does not know to sign-in', async () => {
    apiAnswers(401, { error: { code: 'unauthenticated' } });

    await expect(fetchOrganizations()).rejects.toThrow('redirect:/sign-in');
  });

  it('sends a visitor without cookies to sign-in without asking the API', async () => {
    visitor.cookie = '';
    const fetchMock = apiAnswers(200, { organizations: [] });

    await expect(fetchOrganizations()).rejects.toThrow('redirect:/sign-in');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws for any other trouble, so the error page shows', async () => {
    apiAnswers(503, {});

    await expect(fetchOrganizations()).rejects.toThrow(
      'The API answered 503 to GET /v1/orgs',
    );
  });

  it('throws for an answer that is not an organization list', async () => {
    apiAnswers(200, { organizations: [{ name: 'Acme' }] });

    await expect(fetchOrganizations()).rejects.toThrow();
  });
});

describe('fetchOrganization', () => {
  it('returns the organization from GET /v1/orgs/{slug}', async () => {
    const fetchMock = apiAnswers(200, { organization: acme });

    expect(await fetchOrganization('acme')).toEqual(acme);
    expect(calledUrl(fetchMock)).toBe('http://127.0.0.1:4000/v1/orgs/acme');
  });

  it('keeps a slug from changing the path it is put in', async () => {
    const fetchMock = apiAnswers(404, {});

    await expect(fetchOrganization('../me?x=1')).rejects.toThrow('not-found');
    expect(calledUrl(fetchMock)).toBe(
      'http://127.0.0.1:4000/v1/orgs/..%2Fme%3Fx%3D1',
    );
  });

  it('shows the not-found page when the API answers 404, for an unknown slug and for one the visitor is not a member of alike', async () => {
    apiAnswers(404, { error: { code: 'not_found' } });

    await expect(fetchOrganization('nope')).rejects.toThrow('not-found');
  });

  it('sends a visitor the API does not know to sign-in', async () => {
    apiAnswers(401, {});

    await expect(fetchOrganization('acme')).rejects.toThrow(
      'redirect:/sign-in',
    );
  });

  it('sends a visitor without cookies to sign-in without asking the API', async () => {
    visitor.cookie = '';
    const fetchMock = apiAnswers(200, { organization: acme });

    await expect(fetchOrganization('acme-2')).rejects.toThrow(
      'redirect:/sign-in',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws for any other trouble', async () => {
    apiAnswers(500, {});

    await expect(fetchOrganization('acme-3')).rejects.toThrow(
      'The API answered 500 to GET /v1/orgs/:slug',
    );
  });
});
