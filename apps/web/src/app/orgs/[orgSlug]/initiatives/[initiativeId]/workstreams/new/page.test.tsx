import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const initiatives = vi.hoisted(() => ({ fetchInitiative: vi.fn() }));
const members = vi.hoisted(() => ({
  fetchMembers: vi.fn(),
  fetchFormerNames: vi.fn(),
}));

vi.mock('../../../../../../../session', () => session);
vi.mock('../../../../../../../organizations', () => organizations);
vi.mock('../../../../../../../initiatives', () => initiatives);
vi.mock('../../../../../../../members', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...members,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error('not-found');
  },
}));

import NewWorkstreamPage, { generateMetadata } from './page';

const acme = { id: 'a', name: 'Acme', slug: 'acme', role: 'owner' };
const params = Promise.resolve({ orgSlug: 'acme', initiativeId: 'i1' });

afterEach(() => {
  session.requireUser.mockReset();
  organizations.fetchOrganization.mockReset();
  initiatives.fetchInitiative.mockReset();
  members.fetchMembers.mockReset();
  members.fetchFormerNames.mockReset();
});

function arrange(role: string) {
  session.requireUser.mockResolvedValue({ id: 'u1' });
  organizations.fetchOrganization.mockResolvedValue({ ...acme, role });
  initiatives.fetchInitiative.mockResolvedValue({
    id: 'i1',
    name: 'Dock upgrade',
  });
  members.fetchFormerNames.mockResolvedValue({});
  members.fetchMembers.mockResolvedValue([
    { userId: 'u2', name: 'Eve', email: 'eve@example.com', role: 'viewer' },
  ]);
}

describe('NewWorkstreamPage', () => {
  it('checks the visitor first', async () => {
    session.requireUser.mockRejectedValue(new Error('redirect:/sign-in'));

    await expect(NewWorkstreamPage({ params })).rejects.toThrow(
      'redirect:/sign-in',
    );
    expect(organizations.fetchOrganization).not.toHaveBeenCalled();
  });

  it.each(['owner', 'operator'])(
    'gives an %s the form with the members to choose from, and the way back',
    async (role) => {
      arrange(role);

      const html = renderToStaticMarkup(await NewWorkstreamPage({ params }));

      expect(html.match(/<h1>/g)).toHaveLength(1);
      expect(html).toContain('<h1>New workstream</h1>');
      expect(html).toContain('Create workstream');
      expect(html).toContain('Eve (eve@example.com)');
      expect(html).toContain('href="/orgs/acme/initiatives"');
      expect(html).toContain('href="/orgs/acme/initiatives/i1"');
      expect(html).toContain('aria-label="Breadcrumb"');
    },
  );

  it.each(['contributor', 'viewer'])(
    'is the not-found page for a %s, who may not create, and reads nothing more',
    async (role) => {
      arrange(role);

      await expect(NewWorkstreamPage({ params })).rejects.toThrow('not-found');
      expect(members.fetchMembers).not.toHaveBeenCalled();
      expect(initiatives.fetchInitiative).not.toHaveBeenCalled();
    },
  );

  it('puts the initiative’s name in the page title', async () => {
    arrange('owner');

    expect(await generateMetadata({ params })).toEqual({
      title: 'New workstream · Dock upgrade',
    });
  });
});
