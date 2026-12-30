import type { Metadata } from 'next';
import NextLink from 'next/link';

import {
  canManageInitiatives,
  detailHref,
  listHref,
} from '../../../../../../../initiative-shared';
import { fetchCheckpointPage } from '../../../../../../../checkpoints';
import {
  cursorFromSearch,
  fetchInitiative,
} from '../../../../../../../initiatives';
import {
  fetchFormerNames,
  fetchMembers,
  memberChoices,
} from '../../../../../../../members';
import { fetchOrganization } from '../../../../../../../organizations';
import { requireUser } from '../../../../../../../session';
import { valuesOf } from '../../../../../../../workstream-form';
import { fetchWorkstream } from '../../../../../../../workstreams';

import { WorkstreamForm } from '../workstream-form';

import { CheckpointList } from './checkpoint-list';
import { WorkstreamDetails } from './workstream-details';

interface Props {
  params: Promise<{
    orgSlug: string;
    initiativeId: string;
    workstreamId: string;
  }>;
  searchParams: Promise<{ after?: string | string[] }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orgSlug, initiativeId, workstreamId } = await params;
  const initiative = await fetchInitiative(orgSlug, initiativeId);
  const workstream = await fetchWorkstream(orgSlug, initiativeId, workstreamId);

  return { title: `${workstream.name} · ${initiative.name}` };
}

export default async function WorkstreamPage({ params, searchParams }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug, initiativeId, workstreamId } = await params;
  const organization = await fetchOrganization(orgSlug);
  const initiative = await fetchInitiative(orgSlug, initiativeId);
  const workstream = await fetchWorkstream(orgSlug, initiativeId, workstreamId);
  const cursor = cursorFromSearch((await searchParams).after);
  const checkpoints = await fetchCheckpointPage(
    orgSlug,
    initiativeId,
    workstreamId,
    cursor,
  );
  // Only owners and operators may read the members (and change the workstream).
  const members = canManageInitiatives(organization.role)
    ? await fetchMembers(orgSlug)
    : undefined;
  const formerNames = members ? await fetchFormerNames(orgSlug) : {};

  return (
    <main>
      <nav aria-label="Breadcrumb">
        <NextLink className="rg-link" href={listHref(organization.slug)}>
          Initiatives
        </NextLink>
        <NextLink
          className="rg-link"
          href={detailHref(organization.slug, initiative.id)}
        >
          {initiative.name}
        </NextLink>
      </nav>
      <h1>{workstream.name}</h1>
      {members === undefined ? (
        <WorkstreamDetails workstream={workstream} userId={user.id} />
      ) : (
        <WorkstreamForm
          slug={organization.slug}
          initiativeId={initiative.id}
          workstream={{ id: workstream.id, initial: valuesOf(workstream) }}
          members={memberChoices(members, formerNames, [
            workstream.ownerUserId,
          ])}
        />
      )}
      <CheckpointList
        slug={organization.slug}
        initiativeId={initiative.id}
        workstreamId={workstream.id}
        page={checkpoints}
        cursor={cursor}
        canAdd={members !== undefined}
      />
    </main>
  );
}
