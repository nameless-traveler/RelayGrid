import type { Metadata } from 'next';
import NextLink from 'next/link';

import {
  canManageInitiatives,
  listHref,
} from '../../../../../initiative-shared';
import { fetchInitiative } from '../../../../../initiatives';
import { fetchMembers, memberName } from '../../../../../members';
import { fetchOrganization } from '../../../../../organizations';
import { requireUser } from '../../../../../session';

import { EditInitiativeForm } from './edit-initiative-form';
import { valuesOf } from './edit-initiative';
import { InitiativeDetails } from './initiative-details';

interface Props {
  params: Promise<{ orgSlug: string; initiativeId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orgSlug, initiativeId } = await params;
  const organization = await fetchOrganization(orgSlug);
  const initiative = await fetchInitiative(orgSlug, initiativeId);

  return { title: `${initiative.name} · ${organization.name}` };
}

export default async function InitiativePage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug, initiativeId } = await params;
  const organization = await fetchOrganization(orgSlug);
  const initiative = await fetchInitiative(orgSlug, initiativeId);
  // Only owners and operators may read the members (and change the initiative).
  const members = canManageInitiatives(organization.role)
    ? await fetchMembers(orgSlug)
    : undefined;

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={listHref(organization.slug)}>
          Initiatives
        </NextLink>
      </p>
      <h1>{initiative.name}</h1>
      {members === undefined ? (
        <InitiativeDetails initiative={initiative} userId={user.id} />
      ) : (
        <EditInitiativeForm
          slug={organization.slug}
          initiativeId={initiative.id}
          initial={valuesOf(initiative)}
          members={members.map((member) => ({
            userId: member.userId,
            label: `${memberName(member)} (${member.email})`,
          }))}
        />
      )}
    </main>
  );
}
