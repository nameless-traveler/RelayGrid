import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import { checkpointHref } from '../../../../../../../../../../../checkpoint-shared';
import { fetchCheckpoint } from '../../../../../../../../../../../checkpoints';
import { canManageInitiatives } from '../../../../../../../../../../../initiative-shared';
import {
  fetchMembers,
  memberName,
} from '../../../../../../../../../../../members';
import { fetchOrganization } from '../../../../../../../../../../../organizations';
import { RecordForm } from '../../../../../../../../../../../record-editor';
import { requireUser } from '../../../../../../../../../../../session';

interface Props {
  params: Promise<{
    orgSlug: string;
    initiativeId: string;
    workstreamId: string;
    checkpointId: string;
  }>;
}

/** The checkpoint of the address; one of another workstream is not found. */
async function load(params: Props['params']) {
  const { orgSlug, initiativeId, workstreamId, checkpointId } = await params;
  const checkpoint = await fetchCheckpoint(orgSlug, checkpointId);

  if (
    checkpoint.initiativeId !== initiativeId ||
    checkpoint.workstreamId !== workstreamId
  ) {
    notFound();
  }

  return { orgSlug, checkpoint };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { checkpoint } = await load(params);

  return { title: `New readiness check · ${checkpoint.title}` };
}

export default async function NewCheckPage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  await requireUser();

  const { orgSlug, checkpoint } = await load(params);
  const organization = await fetchOrganization(orgSlug);

  if (!canManageInitiatives(organization.role)) {
    notFound();
  }

  const members = await fetchMembers(orgSlug);
  const back = checkpointHref(
    organization.slug,
    checkpoint.initiativeId,
    checkpoint.workstreamId,
    checkpoint.id,
  );

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={back}>
          {checkpoint.title}
        </NextLink>
      </p>
      <h1>New readiness check</h1>
      <RecordForm
        type="check"
        url={`/v1/orgs/${encodeURIComponent(organization.slug)}/checkpoints/${encodeURIComponent(checkpoint.id)}/readiness-checks`}
        backHref={back}
        members={members.map((member) => ({
          userId: member.userId,
          label: `${memberName(member)} (${member.email})`,
        }))}
      />
    </main>
  );
}
