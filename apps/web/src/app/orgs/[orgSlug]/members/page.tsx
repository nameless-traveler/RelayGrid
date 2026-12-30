import type { Metadata } from 'next';
import NextLink from 'next/link';

import { roleNames } from '../../../../invitation-shared';
import { fetchInvitations } from '../../../../invitations';
import { fetchMembers, memberName } from '../../../../members';
import { InviteForm, WaitingInvitations } from '../../../../members-admin';
import { fetchOrganization } from '../../../../organizations';
import { requireUser } from '../../../../session';

interface Props {
  params: Promise<{ orgSlug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await fetchOrganization((await params).orgSlug);

  return { title: `Members · ${name}` };
}

export default async function MembersPage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  await requireUser();

  const organization = await fetchOrganization((await params).orgSlug);
  // First: it is a not-found page for anyone who may not see the members.
  const invitations = await fetchInvitations(organization.slug);
  const members = await fetchMembers(organization.slug);

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={`/orgs/${organization.slug}`}>
          {organization.name}
        </NextLink>
      </p>
      <h1>Members</h1>
      <ul className="initiative-list" aria-label="Members">
        {members.map((member) => (
          <li key={member.userId}>
            <p className="initiative-name">
              <NextLink
                className="rg-link"
                href={`/orgs/${organization.slug}/members/${member.userId}`}
              >
                {memberName(member)}
              </NextLink>
            </p>
            <p>
              {memberName(member) === member.email ? '' : `${member.email}, `}
              {roleNames[member.role]}
            </p>
          </li>
        ))}
      </ul>
      <h2>Invite someone</h2>
      <InviteForm slug={organization.slug} roles={invitations.invitableRoles} />
      <h2>Waiting invitations</h2>
      <WaitingInvitations slug={organization.slug} items={invitations.items} />
    </main>
  );
}
