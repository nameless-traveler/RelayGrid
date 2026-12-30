import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const initiatives = vi.hoisted(() => ({
  fetchInitiativePage: vi.fn(),
  cursorFromSearch: vi.fn(),
}));

const members = vi.hoisted(() => ({
  fetchMembers: vi.fn(),
  fetchFormerNames: vi.fn(),
}));

vi.mock('../../../../session', () => session);
vi.mock('../../../../organizations', () => organizations);
vi.mock('../../../../initiatives', () => initiatives);
vi.mock('../../../../members', async () => ({
  ...(await vi.importActual<object>('../../../../members')),
  ...members,
}));

import InitiativesPage, { generateMetadata } from './page';

const acme = { id: 'a', name: 'Acme', slug: 'acme', role: 'viewer' };
const params = Promise.resolve({ orgSlug: 'acme' });
const user = {
  id: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
  email: 'v@example.com',
  name: 'V',
};
const eve = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';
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
    {
      id: 'i2',
      name: 'Yard rebuild',
      status: 'planned',
      startDate: null,
      dueDate: null,
      ownerUserId: eve,
    },
  ],
  nextCursor: null,
};

afterEach(() => {
  session.requireUser.mockReset();
  organizations.fetchOrganization.mockReset();
  initiatives.fetchInitiativePage.mockReset();
  initiatives.cursorFromSearch.mockReset();
  members.fetchMembers.mockReset();
  members.fetchFormerNames.mockReset();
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
    expect(html).toContain('href="/orgs/acme/initiatives/i1"');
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
    members.fetchMembers.mockResolvedValue([]);
    members.fetchFormerNames.mockResolvedValue({});

    const html = renderToStaticMarkup(
      await InitiativesPage({ params, searchParams: Promise.resolve({}) }),
    );

    expect(html.includes('href="/orgs/acme/initiatives/new"')).toBe(offered);
    expect(html.includes('New initiative')).toBe(offered);
  });

  it.each([
    ['owner', true],
    ['operator', true],
    ['contributor', false],
    ['viewer', false],
  ])(
    'names another owner to a %s only if they may read the members: %s',
    async (role, named) => {
      session.requireUser.mockResolvedValue(user);
      organizations.fetchOrganization.mockResolvedValue({ ...acme, role });
      initiatives.cursorFromSearch.mockReturnValue(undefined);
      initiatives.fetchInitiativePage.mockResolvedValue(page);
      members.fetchMembers.mockResolvedValue([
        { userId: eve, name: 'Eve', email: 'eve@example.com', role: 'viewer' },
      ]);
      members.fetchFormerNames.mockResolvedValue({});

      const html = renderToStaticMarkup(
        await InitiativesPage({ params, searchParams: Promise.resolve({}) }),
      );

      expect(html.includes('Owner: Eve')).toBe(named);
      expect(members.fetchMembers).toHaveBeenCalledTimes(named ? 1 : 0);
      expect(html).toContain('Owned by you');
    },
  );

  it.each([
    ['owner', 1],
    ['viewer', 0],
  ])('names an owner who left to a %s, asking %s time', async (role, asked) => {
    session.requireUser.mockResolvedValue(user);
    organizations.fetchOrganization.mockResolvedValue({ ...acme, role });
    initiatives.cursorFromSearch.mockReturnValue(undefined);
    initiatives.fetchInitiativePage.mockResolvedValue(page);
    members.fetchMembers.mockResolvedValue([]);
    members.fetchFormerNames.mockResolvedValue({
      [eve]: 'Eve (former member)',
    });

    const html = renderToStaticMarkup(
      await InitiativesPage({ params, searchParams: Promise.resolve({}) }),
    );

    expect(html.includes('Owner: Eve (former member)')).toBe(asked === 1);
    expect(members.fetchFormerNames).toHaveBeenCalledTimes(asked);
  });

  it('puts the organization’s name in the page title', async () => {
    organizations.fetchOrganization.mockResolvedValue(acme);

    expect(await generateMetadata({ params })).toEqual({
      title: 'Initiatives · Acme',
    });
  });
});
