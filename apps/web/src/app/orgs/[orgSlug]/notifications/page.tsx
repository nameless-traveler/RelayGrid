import type { Metadata } from 'next';
import NextLink from 'next/link';

import { InboxList, NotificationChoicesForm } from '../../../../inbox';
import { cursorFromSearch } from '../../../../initiatives';
import {
  fetchInbox,
  fetchNotificationPreferences,
} from '../../../../notifications';
import { fetchOrganization } from '../../../../organizations';
import { requireUser } from '../../../../session';

interface Props {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ after?: string | string[] }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await fetchOrganization((await params).orgSlug);

  return { title: `Notifications · ${name}` };
}

export default async function NotificationsPage({
  params,
  searchParams,
}: Props) {
  // A layout does not run again when the visitor moves between its pages.
  await requireUser();

  const organization = await fetchOrganization((await params).orgSlug);
  const cursor = cursorFromSearch((await searchParams).after);
  const [inbox, preferences] = await Promise.all([
    fetchInbox(organization.slug, { cursor }),
    fetchNotificationPreferences(organization.slug),
  ]);
  const here = `/orgs/${organization.slug}/notifications`;

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={`/orgs/${organization.slug}`}>
          {organization.name}
        </NextLink>
      </p>
      <h1>Notifications</h1>
      <InboxList slug={organization.slug} inbox={inbox} />
      {/* An empty landmark is noise in a screen reader's list of them. */}
      {cursor === undefined && inbox.nextCursor === null ? null : (
        <nav aria-label="Pages">
          {cursor === undefined ? null : (
            <NextLink className="rg-link" href={here}>
              Newest
            </NextLink>
          )}
          {inbox.nextCursor === null ? null : (
            <NextLink
              className="rg-link"
              href={`${here}?after=${encodeURIComponent(inbox.nextCursor)}`}
            >
              Older
            </NextLink>
          )}
        </nav>
      )}
      <h2>Choices</h2>
      <NotificationChoicesForm
        slug={organization.slug}
        preferences={preferences}
      />
    </main>
  );
}
