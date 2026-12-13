import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as Organizations from '../../organizations';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const form = vi.hoisted(() => ({ CreateOrganizationForm: () => 'THE FORM' }));
const organizations = vi.hoisted(() => ({ fetchOrganizations: vi.fn() }));

vi.mock('../../session', () => session);
vi.mock('./create-organization-form', () => form);
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock('../../organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof Organizations>()),
  fetchOrganizations: organizations.fetchOrganizations,
}));

import OrganizationsPage from './page';

const acme = { id: 'a', name: 'Acme', slug: 'acme', role: 'owner' };
const beta = { id: 'b', name: 'Beta', slug: 'beta', role: 'viewer' };

afterEach(() => {
  session.requireUser.mockReset();
  organizations.fetchOrganizations.mockReset();
});

// The layout does not run again when the visitor moves between pages under it
// (client navigation), so the page has to check for itself.
describe('OrganizationsPage', () => {
  it('checks the visitor before it asks for anything', async () => {
    session.requireUser.mockRejectedValue(new Error('redirect:/sign-in'));

    await expect(OrganizationsPage()).rejects.toThrow('redirect:/sign-in');
    expect(organizations.fetchOrganizations).not.toHaveBeenCalled();
  });

  it('lands a visitor with organizations in the first one', async () => {
    session.requireUser.mockResolvedValue({ email: 'ada@example.com' });
    organizations.fetchOrganizations.mockResolvedValue([acme, beta]);

    await expect(OrganizationsPage()).rejects.toThrow('redirect:/orgs/acme');
  });

  it('tells a visitor with none that they are not in one yet', async () => {
    session.requireUser.mockResolvedValue({ email: 'ada@example.com' });
    organizations.fetchOrganizations.mockResolvedValue([]);

    const html = renderToStaticMarkup(await OrganizationsPage());

    expect(html).toContain('<h1>Organizations</h1>');
    expect(html).toContain('You are not in an organization yet.');
    expect(html).toContain('<h2>Create an organization</h2>');
    expect(html).toContain('THE FORM');
  });
});
