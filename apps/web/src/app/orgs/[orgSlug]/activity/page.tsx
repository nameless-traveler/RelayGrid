import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import { fetchActivity } from '../../../../activity';
import { activityHref, activitySentence } from '../../../../activity-shared';
import { canManageInitiatives } from '../../../../initiative-shared';
import { cursorFromSearch } from '../../../../initiatives';
import {
  fetchFormerNames,
  fetchMembers,
  ownerNamesOf,
} from '../../../../members';
import { fetchOrganization } from '../../../../organizations';
import { reviewTimeText } from '../../../../readiness-shared';
import { requireUser } from '../../../../session';

interface Props {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ after?: string | string[] }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await fetchOrganization((await params).orgSlug);

  return { title: `Activity · ${name}` };
}

export default async function ActivityPage({ params, searchParams }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  await requireUser();

  const organization = await fetchOrganization((await params).orgSlug);

  // The feed names who did what: the API refuses everyone else too.
  if (!canManageInitiatives(organization.role)) {
    notFound();
  }

  const cursor = cursorFromSearch((await searchParams).after);
  const [feed, members, formerNames] = await Promise.all([
    fetchActivity(organization.slug, cursor),
    fetchMembers(organization.slug),
    fetchFormerNames(organization.slug),
  ]);
  const names = ownerNamesOf(members, formerNames);
  const here = `/orgs/${organization.slug}/activity`;

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={`/orgs/${organization.slug}`}>
          {organization.name}
        </NextLink>
      </p>
      <h1>Activity</h1>
      {feed.items.length === 0 ? (
        <p>Nothing has happened here yet.</p>
      ) : (
        <ul className="initiative-list" aria-label="Activity, newest first">
          {feed.items.map((event) => {
            const { before, record, after } = activitySentence(event);
            const href = activityHref(organization.slug, event);

            return (
              <li key={event.id}>
                <p>
                  {names[event.actorUserId] ?? 'A former member'} {before}
                  {record === null ? null : (
                    <>
                      {' '}
                      {href === null ? (
                        record
                      ) : (
                        <NextLink className="rg-link" href={href}>
                          {record}
                        </NextLink>
                      )}
                    </>
                  )}
                  {after}.
                </p>
                <p>
                  <time dateTime={event.createdAt}>
                    {reviewTimeText(event.createdAt)}
                  </time>
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {/* An empty landmark is noise in a screen reader's list of them. */}
      {cursor === undefined && feed.nextCursor === null ? null : (
        <nav aria-label="Pages">
          {cursor === undefined ? null : (
            <NextLink className="rg-link" href={here}>
              Newest
            </NextLink>
          )}
          {feed.nextCursor === null ? null : (
            <NextLink
              className="rg-link"
              href={`${here}?after=${encodeURIComponent(feed.nextCursor)}`}
            >
              Older
            </NextLink>
          )}
        </nav>
      )}
    </main>
  );
}
