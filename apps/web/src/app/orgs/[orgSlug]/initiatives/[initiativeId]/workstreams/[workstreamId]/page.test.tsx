import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const initiatives = vi.hoisted(() => ({ fetchInitiative: vi.fn() }));
const workstreams = vi.hoisted(() => ({ fetchWorkstream: vi.fn() }));
const members = vi.hoisted(() => ({
  fetchMembers: vi.fn(),
  memberName: (member: { name: string; email: string }) =>
    member.name === '' ? member.email : member.name,
}));

vi.mock('../../../../../../../session', () => session);
vi.mock('../../../../../../../organizations', () => organizations);
vi.mock('../../../../../../../initiatives', () => initiatives);
vi.mock('../../../../../../../workstreams', () => workstreams);
vi.mock('../../../../../../../members', () => members);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

import WorkstreamPage, { generateMetadata } from './page';

const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const eve = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';
const params = Promise.resolve({
  orgSlug: 'acme',
  initiativeId: 'i1',
  workstreamId: 'w1',
});

afterEach(() => {
  session.requireUser.mockReset();
  organizations.fetchOrganization.mockReset();
  initiatives.fetchInitiative.mockReset();
  workstreams.fetchWorkstream.mockReset();
  members.fetchMembers.mockReset();
});

function arrange(role: string, owner: string | null = eve) {
  session.requireUser.mockResolvedValue({ id: me });
  organizations.fetchOrganization.mockResolvedValue({
    id: 'a',
    name: 'Acme',
    slug: 'acme',
    role,
  });
  initiatives.fetchInitiative.mockResolvedValue({
    id: 'i1',
    name: 'Dock upgrade',
  });
  workstreams.fetchWorkstream.mockResolvedValue({
    id: 'w1',
    initiativeId: 'i1',
    name: 'Customs',
    ownerUserId: owner,
  });
  members.fetchMembers.mockResolvedValue([
    { userId: eve, name: 'Eve', email: 'eve@example.com', role: 'viewer' },
  ]);
}

describe('WorkstreamPage', () => {
  it('checks the visitor first', async () => {
    session.requireUser.mockRejectedValue(new Error('redirect:/sign-in'));

    await expect(WorkstreamPage({ params })).rejects.toThrow(
      'redirect:/sign-in',
    );
    expect(workstreams.fetchWorkstream).not.toHaveBeenCalled();
  });

  it.each(['owner', 'operator'])(
    'gives an %s the form, with the members, under its initiative',
    async (role) => {
      arrange(role);

      const html = renderToStaticMarkup(await WorkstreamPage({ params }));

      expect(workstreams.fetchWorkstream).toHaveBeenCalledWith(
        'acme',
        'i1',
        'w1',
      );
      expect(members.fetchMembers).toHaveBeenCalledWith('acme');
      expect(html.match(/<h1>/g)).toHaveLength(1);
      expect(html).toContain('<h1>Customs</h1>');
      expect(html).toContain('Save changes');
      expect(html).toContain('Eve (eve@example.com)');
      expect(html).toContain('href="/orgs/acme/initiatives/i1"');
      expect(html).toContain('Dock upgrade');
    },
  );

  it.each(['contributor', 'viewer'])(
    'gives a %s the page without a form, and without reading the members',
    async (role) => {
      arrange(role, null);

      const html = renderToStaticMarkup(await WorkstreamPage({ params }));

      expect(members.fetchMembers).not.toHaveBeenCalled();
      expect(html).toContain('<h1>Customs</h1>');
      expect(html).not.toContain('<form');
      expect(html).not.toContain('eve@example.com');
    },
  );

  it('tells a contributor of their own ownership, and nothing of another owner', async () => {
    arrange('contributor', me);
    expect(renderToStaticMarkup(await WorkstreamPage({ params }))).toContain(
      'You',
    );

    arrange('contributor', eve);
    const html = renderToStaticMarkup(await WorkstreamPage({ params }));
    expect(html).not.toContain('Owner');
    expect(html).not.toContain(eve);
  });

  it('puts the workstream and its initiative in the page title', async () => {
    arrange('owner');

    expect(await generateMetadata({ params })).toEqual({
      title: 'Customs · Dock upgrade',
    });
  });
});
