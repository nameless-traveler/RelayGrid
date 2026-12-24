import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const initiatives = vi.hoisted(() => ({
  fetchInitiative: vi.fn(),
  cursorFromSearch: vi.fn(),
}));
const workstreams = vi.hoisted(() => ({ fetchWorkstreamPage: vi.fn() }));
const members = vi.hoisted(() => ({
  fetchMembers: vi.fn(),
  ownerNamesOf: (list: Array<{ userId: string; name: string }>) =>
    Object.fromEntries(list.map((member) => [member.userId, member.name])),
  memberName: (member: { name: string; email: string }) =>
    member.name === '' ? member.email : member.name,
}));
const readiness = vi.hoisted(() => ({
  fetchInitiativeReadiness: vi.fn(),
  fetchDecisionPage: vi.fn(),
}));
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('../../../../../session', () => session);
vi.mock('../../../../../organizations', () => organizations);
vi.mock('../../../../../initiatives', () => initiatives);
vi.mock('../../../../../members', () => members);
vi.mock('../../../../../workstreams', () => workstreams);
vi.mock('../../../../../readiness', () => readiness);
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import InitiativePage, { generateMetadata } from './page';

const acme = { id: 'a', name: 'Acme', slug: 'acme', role: 'owner' };
const user = {
  id: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
  email: 'o@example.com',
  name: 'O',
};
const elsewhere = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';
const initiative = {
  id: 'i1',
  name: 'Dock upgrade',
  status: 'active',
  startDate: '2026-01-05',
  dueDate: null,
  ownerUserId: elsewhere,
};
const params = Promise.resolve({ orgSlug: 'acme', initiativeId: 'i1' });
const searchParams = Promise.resolve({});
const workstreamPage = {
  items: [
    { id: 'w1', initiativeId: 'i1', name: 'Customs', ownerUserId: elsewhere },
    { id: 'w2', initiativeId: 'i1', name: 'Yard', ownerUserId: user.id },
  ],
  nextCursor: null,
};

afterEach(() => {
  session.requireUser.mockReset();
  organizations.fetchOrganization.mockReset();
  initiatives.fetchInitiative.mockReset();
  members.fetchMembers.mockReset();
  initiatives.cursorFromSearch.mockReset();
  workstreams.fetchWorkstreamPage.mockReset();
});

function arrange(role: string, owner: string | null = elsewhere) {
  readiness.fetchInitiativeReadiness.mockResolvedValue({
    asOf: '2026-12-24',
    level: 'on_track',
    checkpoints: { blocked: 0, at_risk: 0, on_track: 2, closed: 0 },
    reasons: [],
    moreReasons: 0,
  });
  readiness.fetchDecisionPage.mockResolvedValue({
    items: [
      {
        id: 'd1',
        initiativeId: 'i1',
        title: 'Which berth',
        state: 'open',
        dueDate: '2026-02-01',
        ownerUserId: elsewhere,
      },
    ],
    nextCursor: 'n1',
  });
  session.requireUser.mockResolvedValue(user);
  initiatives.cursorFromSearch.mockReturnValue(undefined);
  workstreams.fetchWorkstreamPage.mockResolvedValue(workstreamPage);
  organizations.fetchOrganization.mockResolvedValue({ ...acme, role });
  initiatives.fetchInitiative.mockResolvedValue({
    ...initiative,
    ownerUserId: owner,
  });
  members.fetchMembers.mockResolvedValue([
    {
      userId: elsewhere,
      name: 'Eve',
      email: 'eve@example.com',
      role: 'viewer',
    },
    { userId: user.id, name: '', email: 'o@example.com', role: 'owner' },
  ]);
}

describe('InitiativePage', () => {
  it('checks the visitor first, since a layout does not run again on client navigation', async () => {
    session.requireUser.mockRejectedValue(new Error('redirect:/sign-in'));

    await expect(InitiativePage({ params, searchParams })).rejects.toThrow(
      'redirect:/sign-in',
    );
    expect(initiatives.fetchInitiative).not.toHaveBeenCalled();
  });

  it.each(['owner', 'operator'])(
    'gives an %s the form, with the members to choose an owner from',
    async (role) => {
      arrange(role);

      const html = renderToStaticMarkup(
        await InitiativePage({ params, searchParams }),
      );

      expect(initiatives.fetchInitiative).toHaveBeenCalledWith('acme', 'i1');
      expect(members.fetchMembers).toHaveBeenCalledWith('acme');
      expect(html.match(/<h1>/g)).toHaveLength(1);
      expect(html).toContain('<h1>Dock upgrade</h1>');
      expect(html).toContain('Save changes');
      expect(html).toContain('Eve (eve@example.com)');
      expect(html).toContain('o@example.com (o@example.com)');
      expect(html).toContain('href="/orgs/acme/initiatives"');
    },
  );

  it.each(['contributor', 'viewer'])(
    'gives a %s the facts only: no form, and no read of the members',
    async (role) => {
      arrange(role, null);

      const html = renderToStaticMarkup(
        await InitiativePage({ params, searchParams }),
      );

      expect(members.fetchMembers).not.toHaveBeenCalled();
      expect(html).toContain('<h1>Dock upgrade</h1>');
      expect(html).toContain('Start date');
      expect(html).not.toContain('Save changes');
      expect(html).not.toContain('<form');
      expect(html).not.toContain('eve@example.com');
    },
  );

  it('tells a contributor of their own ownership, and nothing of another owner', async () => {
    arrange('contributor', user.id);
    expect(
      renderToStaticMarkup(await InitiativePage({ params, searchParams })),
    ).toContain('You');

    arrange('contributor', elsewhere);
    const html = renderToStaticMarkup(
      await InitiativePage({ params, searchParams }),
    );
    expect(html).not.toContain('Owner');
    expect(html).not.toContain(elsewhere);
  });

  it.each([
    ['owner', true],
    ['operator', true],
    ['contributor', false],
    ['viewer', false],
  ])(
    'lists the workstreams, naming their owners and offering a new one only to a %s who manages: %s',
    async (role, manages) => {
      arrange(role);

      const html = renderToStaticMarkup(
        await InitiativePage({ params, searchParams }),
      );

      expect(workstreams.fetchWorkstreamPage).toHaveBeenCalledWith(
        'acme',
        'i1',
        undefined,
      );
      expect(html).toContain('Workstreams');
      expect(html).toContain('href="/orgs/acme/initiatives/i1/workstreams/w1"');
      expect(html).toContain('Owned by you');
      expect(html.includes('Owner: Eve')).toBe(manages);
      expect(html.includes('New workstream')).toBe(manages);
    },
  );

  it.each([
    ['owner', true],
    ['viewer', false],
  ])(
    'shows the readiness and the decisions, naming an owner and offering a new one only to a %s who manages: %s',
    async (role, manages) => {
      arrange(role);

      const html = renderToStaticMarkup(
        await InitiativePage({ params, searchParams }),
      );

      expect(html).toContain('On track');
      expect(html).toContain('2 on track');
      expect(html).toContain('href="/orgs/acme/initiatives/i1/decisions/d1"');
      expect(html).toContain('Open, due 2026-02-01');
      expect(html).toContain('href="/orgs/acme/initiatives/i1?decisions=n1"');
      expect(html).not.toContain('First decisions');
      expect(html.includes('New decision')).toBe(manages);
      expect(html.includes('eve@example.com')).toBe(manages);
    },
  );

  it('asks for the page of workstreams the address names', async () => {
    arrange('owner');
    initiatives.cursorFromSearch.mockReturnValue('c1');

    await InitiativePage({
      params,
      searchParams: Promise.resolve({ after: 'c1' }),
    });

    expect(initiatives.cursorFromSearch).toHaveBeenCalledWith('c1');
    expect(workstreams.fetchWorkstreamPage).toHaveBeenCalledWith(
      'acme',
      'i1',
      'c1',
    );
  });

  it('puts the initiative and the organization in the page title', async () => {
    organizations.fetchOrganization.mockResolvedValue(acme);
    initiatives.fetchInitiative.mockResolvedValue(initiative);

    expect(await generateMetadata({ params })).toEqual({
      title: 'Dock upgrade · Acme',
    });
  });
});
