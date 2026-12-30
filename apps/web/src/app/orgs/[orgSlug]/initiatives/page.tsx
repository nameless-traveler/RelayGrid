import type { Metadata } from 'next';
import NextLink from 'next/link';

import { cursorFromSearch, fetchInitiativePage } from '../../../../initiatives';
import {
  fetchFormerNames,
  fetchMembers,
  ownerNamesOf,
} from '../../../../members';
import { canManageInitiatives, newHref } from '../../../../initiative-shared';
import { fetchOrganization } from '../../../../organizations';
import { requireUser } from '../../../../session';

import { InitiativeList } from './initiative-list';

interface Props {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ after?: string | string[] }>;
}

export async function generateMetadata({
  params,
}: Pick<Props, 'params'>): Promise<Metadata> {
  const { orgSlug } = await params;

  return { title: `Initiatives · ${(await fetchOrganization(orgSlug)).name}` };
}

export default async function InitiativesPage({ params, searchParams }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug } = await params;
  const organization = await fetchOrganization(orgSlug);
  const cursor = cursorFromSearch((await searchParams).after);
  const page = await fetchInitiativePage(orgSlug, cursor);
  // Only owners and operators may read the members, so only they see names.
  const ownerNames = canManageInitiatives(organization.role)
    ? ownerNamesOf(await fetchMembers(orgSlug), await fetchFormerNames(orgSlug))
    : undefined;

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={`/orgs/${organization.slug}`}>
          {organization.name}
        </NextLink>
      </p>
      <h1>Initiatives</h1>
      {canManageInitiatives(organization.role) ? (
        <p>
          <NextLink className="rg-link" href={newHref(organization.slug)}>
            New initiative
          </NextLink>
        </p>
      ) : null}
      <InitiativeList
        slug={organization.slug}
        userId={user.id}
        page={page}
        cursor={cursor}
        ownerNames={ownerNames}
      />
    </main>
  );
}
