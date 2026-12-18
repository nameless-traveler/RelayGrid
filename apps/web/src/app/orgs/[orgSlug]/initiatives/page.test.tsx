import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const initiatives = vi.hoisted(() => ({
  fetchInitiativePage: vi.fn(),
  cursorFromSearch: vi.fn(),
}));

vi.mock('../../../../session', () => session);
vi.mock('../../../../organizations', () => organizations);
vi.mock('../../../../initiatives', () => initiatives);

import InitiativesPage, { generateMetadata } from './page';

const acme = { id: 'a', name: 'Acme', slug: 'acme', role: 'viewer' };
const params = Promise.resolve({ orgSlug: 'acme' });
const user = {
  id: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
  email: 'v@example.com',
  name: 'V',
};
const page = {
  items: [
    {
      id: 'i1',
      name: 'Dock upgrade',
      status: 'active',
      startDate: null,
      dueDate: null,
      ownerUserId: user.id,
    },
  ],
  nextCursor: null,
};

afterEach(() => {
  session.requireUser.mockReset();
  organizations.fetchOrganization.mockReset();
  initiatives.fetchInitiativePage.mockReset();
  initiatives.cursorFromSearch.mockReset();
});

describe('InitiativesPage', () => {
  it('checks the visitor first, since a layout does not run again on client navigation', async () => {
    session.requireUser.mockRejectedValue(new Error('redirect:/sign-in'));

    await expect(
      InitiativesPage({ params, searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('redirect:/sign-in');
    expect(initiatives.fetchInitiativePage).not.toHaveBeenCalled();
  });

  it('shows the organization’s initiatives, one heading, a way back, and the visitor’s own ownership', async () => {
    session.requireUser.mockResolvedValue(user);
    organizations.fetchOrganization.mockResolvedValue(acme);
    initiatives.cursorFromSearch.mockReturnValue('cur');
    initiatives.fetchInitiativePage.mockResolvedValue(page);

    const html = renderToStaticMarkup(
      await InitiativesPage({
        params,
        searchParams: Promise.resolve({ after: 'cur' }),
      }),
    );

    expect(initiatives.cursorFromSearch).toHaveBeenCalledWith('cur');
    expect(initiatives.fetchInitiativePage).toHaveBeenCalledWith('acme', 'cur');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<h1>Initiatives</h1>');
    expect(html).toContain('Dock upgrade');
    expect(html).toContain('Owned by you');
    expect(html).toContain('href="/orgs/acme"');
  });

  it.each([
    ['owner', true],
    ['operator', true],
    ['contributor', false],
    ['viewer', false],
  ])('offers a %s the create page: %s', async (role, offered) => {
    session.requireUser.mockResolvedValue(user);
    organizations.fetchOrganization.mockResolvedValue({ ...acme, role });
    initiatives.cursorFromSearch.mockReturnValue(undefined);
    initiatives.fetchInitiativePage.mockResolvedValue(page);

    const html = renderToStaticMarkup(
      await InitiativesPage({ params, searchParams: Promise.resolve({}) }),
    );

    expect(html.includes('href="/orgs/acme/initiatives/new"')).toBe(offered);
    expect(html.includes('New initiative')).toBe(offered);
  });

  it('puts the organization’s name in the page title', async () => {
    organizations.fetchOrganization.mockResolvedValue(acme);

    expect(await generateMetadata({ params })).toEqual({
      title: 'Initiatives · Acme',
    });
  });
});
