import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import {
  canManageInitiatives,
  detailHref,
} from '../../../../../../../initiative-shared';
import { fetchInitiative } from '../../../../../../../initiatives';
import { fetchMembers, memberName } from '../../../../../../../members';
import { fetchOrganization } from '../../../../../../../organizations';
import { RecordForm } from '../../../../../../../record-editor';
import { requireUser } from '../../../../../../../session';

interface Props {
  params: Promise<{ orgSlug: string; initiativeId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orgSlug, initiativeId } = await params;
  const initiative = await fetchInitiative(orgSlug, initiativeId);

  return { title: `New decision · ${initiative.name}` };
}

export default async function NewDecisionPage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  await requireUser();

  const { orgSlug, initiativeId } = await params;
  const organization = await fetchOrganization(orgSlug);

  if (!canManageInitiatives(organization.role)) {
    notFound();
  }

  const initiative = await fetchInitiative(orgSlug, initiativeId);
  const members = await fetchMembers(orgSlug);
  const back = detailHref(organization.slug, initiative.id);

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={back}>
          {initiative.name}
        </NextLink>
      </p>
      <h1>New decision</h1>
      <RecordForm
        type="decision"
        url={`/v1/orgs/${encodeURIComponent(organization.slug)}/initiatives/${encodeURIComponent(initiative.id)}/decisions`}
        backHref={back}
        members={members.map((member) => ({
          userId: member.userId,
          label: `${memberName(member)} (${member.email})`,
        }))}
      />
    </main>
  );
}
