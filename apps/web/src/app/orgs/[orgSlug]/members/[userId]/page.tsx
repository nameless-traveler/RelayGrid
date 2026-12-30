import type { Metadata } from 'next';
import NextLink from 'next/link';

import { canManageInitiatives } from '../../../../../initiative-shared';
import { roleNames } from '../../../../../invitation-shared';
import { RemoveMember, RoleForm } from '../../../../../member-actions';
import { fetchMember } from '../../../../../member-details';
import { memberName } from '../../../../../members';
import { fetchOrganization } from '../../../../../organizations';
import { requireUser } from '../../../../../session';

interface Props {
  params: Promise<{ orgSlug: string; userId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orgSlug, userId } = await params;
  const { name } = await fetchOrganization(orgSlug);
  const { member } = await fetchMember(orgSlug, userId);

  return { title: `${memberName(member)} · ${name}` };
}

export default async function MemberPage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug, userId } = await params;
  const organization = await fetchOrganization(orgSlug);
  const { member, assignableRoles, removable, unfinishedWork } =
    await fetchMember(organization.slug, userId);
  const self = member.userId === user.id;
  const manages = canManageInitiatives(organization.role);

  return (
    <main>
      <p>
        <NextLink
          className="rg-link"
          href={`/orgs/${organization.slug}${manages ? '/members' : ''}`}
        >
          {manages ? 'Members' : organization.name}
        </NextLink>
      </p>
      <h1>{self ? 'Your membership' : memberName(member)}</h1>
      <dl className="initiative-facts">
        <dt>Email</dt>
        <dd>{member.email}</dd>
        <dt>Role</dt>
        <dd>{roleNames[member.role]}</dd>
      </dl>
      {assignableRoles.length === 0 ? null : (
        <>
          <h2>Change the role</h2>
          <RoleForm
            key={member.role}
            slug={organization.slug}
            userId={member.userId}
            current={member.role}
            roles={assignableRoles}
            self={self}
            invitations={unfinishedWork.invitations}
          />
        </>
      )}
      {removable ? (
        <>
          <h2>{self ? 'Leave' : 'Remove'}</h2>
          <RemoveMember
            slug={organization.slug}
            userId={member.userId}
            self={self}
            work={unfinishedWork}
          />
        </>
      ) : (
        <p>Your role does not let you change this member.</p>
      )}
    </main>
  );
}
