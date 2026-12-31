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
  showFromSearch,
  viewFromSearch,
} from '../../../../../../map-filters';
import { MapView } from '../../../../../../map-view';
import {
  fetchFormerNames,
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
  searchParams,
}: Props): Promise<Metadata> {
  const { orgSlug, initiativeId } = await params;
  const { initiative } = await fetchDeliveryMap(orgSlug, initiativeId);
  // Each view says which it is, so that a change of view can be told apart.
  const view = viewFromSearch(await searchParams);
  const name = view === 'list' ? 'Delivery map' : `Delivery map (${view})`;

  return { title: `${name} · ${initiative.name}` };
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

  const search = await searchParams;

  const view = viewFromSearch(search);

  return (
    <main className={view === 'list' ? undefined : 'map-wide'}>
      <p>
        <NextLink
          className="rg-link"
          href={detailHref(organization.slug, map.initiative.id)}
        >
          {map.initiative.name}
        </NextLink>
      </p>
      <h1>Delivery map</h1>
      <MapView
        slug={organization.slug}
        map={map}
        userId={user.id}
        names={
          members === undefined
            ? undefined
            : ownerNamesOf(members, await fetchFormerNames(orgSlug))
        }
        choices={choices}
        filters={filtersFromSearch(search, choices)}
        view={view}
        show={showFromSearch(search)}
      />
    </main>
  );
}
