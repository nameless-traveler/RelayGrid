import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import {
  canManageInitiatives,
  detailHref,
  listHref,
} from '../../../../../../../initiative-shared';
import { fetchInitiative } from '../../../../../../../initiatives';
import { fetchMembers, memberName } from '../../../../../../../members';
import { fetchOrganization } from '../../../../../../../organizations';
import { requireUser } from '../../../../../../../session';

import { WorkstreamForm } from '../workstream-form';

interface Props {
  params: Promise<{ orgSlug: string; initiativeId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orgSlug, initiativeId } = await params;

  return {
    title: `New workstream · ${(await fetchInitiative(orgSlug, initiativeId)).name}`,
  };
}

export default async function NewWorkstreamPage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  await requireUser();

  const { orgSlug, initiativeId } = await params;
  const organization = await fetchOrganization(orgSlug);

  // The API lets only owners and operators create; the page is not for anyone else.
  if (!canManageInitiatives(organization.role)) {
    notFound();
  }

  const initiative = await fetchInitiative(orgSlug, initiativeId);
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
      </nav>
      <h1>New workstream</h1>
      <WorkstreamForm
        slug={organization.slug}
        initiativeId={initiative.id}
        members={members.map((member) => ({
          userId: member.userId,
          label: `${memberName(member)} (${member.email})`,
        }))}
      />
    </main>
  );
}
