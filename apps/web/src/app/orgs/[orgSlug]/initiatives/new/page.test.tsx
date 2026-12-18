import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));

vi.mock('../../../../../session', () => session);
vi.mock('../../../../../organizations', () => organizations);
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
}));
vi.mock('./create-initiative-form', () => ({
  CreateInitiativeForm: ({ slug }: { slug: string }) => (
    <form data-slug={slug} />
  ),
}));

import NewInitiativePage, { metadata } from './page';

const params = Promise.resolve({ orgSlug: 'acme' });
const organization = (role: string) => ({
  id: 'a',
  name: 'Acme',
  slug: 'acme',
  role,
});

afterEach(() => {
  session.requireUser.mockReset();
  organizations.fetchOrganization.mockReset();
});

describe('NewInitiativePage', () => {
  it('checks the visitor first, since a layout does not run again on client navigation', async () => {
    session.requireUser.mockRejectedValue(new Error('redirect:/sign-in'));

    await expect(NewInitiativePage({ params })).rejects.toThrow(
      'redirect:/sign-in',
    );
    expect(organizations.fetchOrganization).not.toHaveBeenCalled();
  });

  it.each(['owner', 'operator'])(
    'shows the form to an %s, with one heading and a way back to the list',
    async (role) => {
      session.requireUser.mockResolvedValue({ id: 'u' });
      organizations.fetchOrganization.mockResolvedValue(organization(role));

      const html = renderToStaticMarkup(await NewInitiativePage({ params }));

      expect(html).toContain('<h1>New initiative</h1>');
      expect(html.match(/<h1>/g)).toHaveLength(1);
      expect(html).toContain('data-slug="acme"');
      expect(html).toContain('href="/orgs/acme/initiatives"');
    },
  );

  it.each(['contributor', 'viewer'])(
    'is the not-found page for a %s, who cannot create an initiative',
    async (role) => {
      session.requireUser.mockResolvedValue({ id: 'u' });
      organizations.fetchOrganization.mockResolvedValue(organization(role));

      await expect(NewInitiativePage({ params })).rejects.toThrow('not-found');
    },
  );

  it('has its own page title', () => {
    expect(metadata).toEqual({ title: 'New initiative' });
  });
});
