import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import {
  canManageInitiatives,
  detailHref,
  listHref,
  workstreamHref,
} from '../../../../../../../../../initiative-shared';
import { fetchInitiative } from '../../../../../../../../../initiatives';
import { fetchMembers, memberName } from '../../../../../../../../../members';
import { fetchOrganization } from '../../../../../../../../../organizations';
import { requireUser } from '../../../../../../../../../session';
import { fetchWorkstream } from '../../../../../../../../../workstreams';

import { CheckpointForm } from '../checkpoint-form';

interface Props {
  params: Promise<{
    orgSlug: string;
    initiativeId: string;
    workstreamId: string;
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orgSlug, initiativeId, workstreamId } = await params;
  const workstream = await fetchWorkstream(orgSlug, initiativeId, workstreamId);

  return { title: `New checkpoint · ${workstream.name}` };
}

export default async function NewCheckpointPage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  await requireUser();

  const { orgSlug, initiativeId, workstreamId } = await params;
  const organization = await fetchOrganization(orgSlug);

  // The API lets only owners and operators create; the page is not for anyone else.
  if (!canManageInitiatives(organization.role)) {
    notFound();
  }

  const initiative = await fetchInitiative(orgSlug, initiativeId);
  const workstream = await fetchWorkstream(orgSlug, initiativeId, workstreamId);
  const members = await fetchMembers(orgSlug);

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
        <NextLink
          className="rg-link"
          href={workstreamHref(organization.slug, initiative.id, workstream.id)}
        >
          {workstream.name}
        </NextLink>
      </nav>
      <h1>New checkpoint</h1>
      <CheckpointForm
        slug={organization.slug}
        initiativeId={initiative.id}
        workstreamId={workstream.id}
        members={members.map((member) => ({
          userId: member.userId,
          label: `${memberName(member)} (${member.email})`,
        }))}
      />
    </main>
  );
}
