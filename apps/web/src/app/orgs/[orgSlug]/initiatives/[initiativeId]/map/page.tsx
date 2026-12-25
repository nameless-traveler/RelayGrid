import type { Metadata } from 'next';
import NextLink from 'next/link';

import { fetchDeliveryMap } from '../../../../../../delivery-map';
import {
  canManageInitiatives,
  detailHref,
} from '../../../../../../initiative-shared';
import {
  filterChoices,
  filtersFromSearch,
} from '../../../../../../map-filters';
import { MapList } from '../../../../../../map-list';
import {
  fetchMembers,
  memberName,
  ownerNamesOf,
} from '../../../../../../members';
import { fetchOrganization } from '../../../../../../organizations';
import { requireUser } from '../../../../../../session';

interface Props {
  params: Promise<{ orgSlug: string; initiativeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({
  params,
}: Pick<Props, 'params'>): Promise<Metadata> {
  const { orgSlug, initiativeId } = await params;
  const { initiative } = await fetchDeliveryMap(orgSlug, initiativeId);

  return { title: `Delivery map · ${initiative.name}` };
}

export default async function MapPage({ params, searchParams }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug, initiativeId } = await params;
  const organization = await fetchOrganization(orgSlug);
  const map = await fetchDeliveryMap(orgSlug, initiativeId);
  // Only owners and operators may read the members, and so filter by them.
  const members = canManageInitiatives(organization.role)
    ? await fetchMembers(orgSlug)
    : undefined;
  const choices = filterChoices(
    map.workstreams,
    user.id,
    members?.map((member) => ({
      value: member.userId,
      label: memberName(member),
    })),
  );

  return (
    <main>
      <p>
        <NextLink
          className="rg-link"
          href={detailHref(organization.slug, map.initiative.id)}
        >
          {map.initiative.name}
        </NextLink>
      </p>
      <h1>Delivery map</h1>
      <MapList
        slug={organization.slug}
        map={map}
        userId={user.id}
        names={members === undefined ? undefined : ownerNamesOf(members)}
        choices={choices}
        filters={filtersFromSearch(await searchParams, choices)}
      />
    </main>
  );
}
