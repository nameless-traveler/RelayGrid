import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const initiatives = vi.hoisted(() => ({ fetchInitiative: vi.fn() }));
const members = vi.hoisted(() => ({
  fetchMembers: vi.fn(),
  memberName: (member: { name: string; email: string }) =>
    member.name === '' ? member.email : member.name,
}));
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('../../../../../session', () => session);
vi.mock('../../../../../organizations', () => organizations);
vi.mock('../../../../../initiatives', () => initiatives);
vi.mock('../../../../../members', () => members);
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

afterEach(() => {
  session.requireUser.mockReset();
  organizations.fetchOrganization.mockReset();
  initiatives.fetchInitiative.mockReset();
  members.fetchMembers.mockReset();
});

function arrange(role: string, owner: string | null = elsewhere) {
  session.requireUser.mockResolvedValue(user);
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

    await expect(InitiativePage({ params })).rejects.toThrow(
      'redirect:/sign-in',
    );
    expect(initiatives.fetchInitiative).not.toHaveBeenCalled();
  });

  it.each(['owner', 'operator'])(
    'gives an %s the form, with the members to choose an owner from',
    async (role) => {
      arrange(role);

      const html = renderToStaticMarkup(await InitiativePage({ params }));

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

      const html = renderToStaticMarkup(await InitiativePage({ params }));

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
    expect(renderToStaticMarkup(await InitiativePage({ params }))).toContain(
      'You',
    );

    arrange('contributor', elsewhere);
    const html = renderToStaticMarkup(await InitiativePage({ params }));
    expect(html).not.toContain('Owner');
    expect(html).not.toContain(elsewhere);
  });

  it('puts the initiative and the organization in the page title', async () => {
    organizations.fetchOrganization.mockResolvedValue(acme);
    initiatives.fetchInitiative.mockResolvedValue(initiative);

    expect(await generateMetadata({ params })).toEqual({
      title: 'Dock upgrade · Acme',
    });
  });
});
