import type { Metadata } from 'next';
import NextLink from 'next/link';

import { canManageInitiatives } from '../../../initiative-shared';
import { fetchInbox } from '../../../notifications';
import { fetchOrganization, fetchOrganizations } from '../../../organizations';
import { requireUser } from '../../../session';

interface Props {
  params: Promise<{ orgSlug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orgSlug } = await params;

  return { title: (await fetchOrganization(orgSlug)).name };
}

export default async function OrganizationPage({ params }: Props) {
  const user = await requireUser();

  const organization = await fetchOrganization((await params).orgSlug);
  // One row is enough: the count is of all of them.
  const { unread } = await fetchInbox(organization.slug, { limit: 1 });
  // A way to the others, only for someone who has others to go to.
  const several = (await fetchOrganizations()).length > 1;

  return (
    <main>
      <h1>{organization.name}</h1>
      <p>Your role: {organization.role}.</p>
      <nav aria-label="Organization">
        <NextLink
          className="rg-link"
          href={`/orgs/${organization.slug}/next-actions`}
        >
          Your next actions
        </NextLink>
        <NextLink
          className="rg-link"
          href={`/orgs/${organization.slug}/notifications`}
        >
          {unread === 0 ? 'Notifications' : `Notifications (${unread} unread)`}
        </NextLink>
        <NextLink
          className="rg-link"
          href={`/orgs/${organization.slug}/initiatives`}
        >
          Initiatives
        </NextLink>
        {/* The activity, members, and invitations are for owners and operators. */}
        {canManageInitiatives(organization.role) ? (
          <>
            <NextLink
              className="rg-link"
              href={`/orgs/${organization.slug}/activity`}
            >
              Activity
            </NextLink>
            <NextLink
              className="rg-link"
              href={`/orgs/${organization.slug}/members`}
            >
              Members
            </NextLink>
          </>
        ) : null}
        <NextLink
          className="rg-link"
          href={`/orgs/${organization.slug}/members/${user.id}`}
        >
          Your membership
        </NextLink>
        {several ? (
          <NextLink className="rg-link" href="/orgs">
            Your organizations
          </NextLink>
        ) : null}
      </nav>
    </main>
  );
}
