import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const inbox = vi.hoisted(() => ({ nextCursor: null as string | null }));

vi.mock('../../../../session', () => ({ requireUser: vi.fn() }));
vi.mock('../../../../organizations', () => ({
  fetchOrganization: () => Promise.resolve({ name: 'Acme', slug: 'acme' }),
}));
vi.mock('../../../../notifications', () => ({
  fetchInbox: () => Promise.resolve(inbox),
  fetchNotificationPreferences: () => Promise.resolve({}),
}));
vi.mock('../../../../inbox', () => ({
  InboxList: () => null,
  NotificationChoicesForm: () => null,
}));

import NotificationsPage from './page';

const open = async (after?: string) =>
  renderToStaticMarkup(
    await NotificationsPage({
      params: Promise.resolve({ orgSlug: 'acme' }),
      searchParams: Promise.resolve(after === undefined ? {} : { after }),
    }),
  );

describe('NotificationsPage', () => {
  it('has no landmark for pages when there is one page', async () => {
    inbox.nextCursor = null;

    expect(await open()).not.toContain('<nav');
  });

  it('links to older ones when there are more', async () => {
    inbox.nextCursor = 'next';

    const html = await open();

    expect(html).toContain('<nav aria-label="Pages">');
    expect(html).toContain('>Older</a>');
    expect(html).not.toContain('>Newest</a>');
  });

  it('links back to the newest from an older page', async () => {
    inbox.nextCursor = null;

    const html = await open('some-cursor');

    expect(html).toContain('>Newest</a>');
    expect(html).not.toContain('>Older</a>');
  });
});
