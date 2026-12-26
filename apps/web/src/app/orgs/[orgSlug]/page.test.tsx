import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const notifications = vi.hoisted(() => ({
  fetchInbox: vi.fn(() => Promise.resolve({ unread: 2 })),
}));

vi.mock('../../../session', () => session);
vi.mock('../../../organizations', () => organizations);
vi.mock('../../../notifications', () => notifications);

import OrganizationPage, { generateMetadata } from './page';

const acme = { id: 'a', name: 'Acme', slug: 'acme', role: 'operator' };
const params = Promise.resolve({ orgSlug: 'acme' });

afterEach(() => {
  session.requireUser.mockReset();
  organizations.fetchOrganization.mockReset();
});

describe('OrganizationPage', () => {
  it('checks the visitor first, since a layout does not run again on client navigation', async () => {
    session.requireUser.mockRejectedValue(new Error('redirect:/sign-in'));

    await expect(OrganizationPage({ params })).rejects.toThrow(
      'redirect:/sign-in',
    );
    expect(organizations.fetchOrganization).not.toHaveBeenCalled();
  });

  it('shows the organization named in the address, with the visitor’s role', async () => {
    session.requireUser.mockResolvedValue({ email: 'ada@example.com' });
    organizations.fetchOrganization.mockResolvedValue(acme);

    const html = renderToStaticMarkup(await OrganizationPage({ params }));

    expect(organizations.fetchOrganization).toHaveBeenCalledWith('acme');
    expect(html).toContain('<h1>Acme</h1>');
    expect(html).toContain('Your role: operator.');
    expect(html).toContain('href="/orgs/acme/initiatives"');
    expect(html).toContain('href="/orgs/acme/next-actions"');
    expect(html).toContain('href="/orgs/acme/notifications"');
    expect(html).toContain('Notifications (2 unread)');
  });

  it('puts the organization’s name in the page title', async () => {
    organizations.fetchOrganization.mockResolvedValue(acme);

    expect(await generateMetadata({ params })).toEqual({ title: 'Acme' });
  });
});
