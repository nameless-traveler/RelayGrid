import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import { checkpointHref } from '../../../../../../../../../../../checkpoint-shared';
import { fetchCheckpoint } from '../../../../../../../../../../../checkpoints';
import { canManageInitiatives } from '../../../../../../../../../../../initiative-shared';
import {
  fetchMembers,
  memberName,
  ownerNamesOf,
} from '../../../../../../../../../../../members';
import { fetchOrganization } from '../../../../../../../../../../../organizations';
import { ownerText } from '../../../../../../../../../../../owners';
import { fetchCheck } from '../../../../../../../../../../../readiness';
import {
  checkCommands,
  outcomeText,
} from '../../../../../../../../../../../readiness-shared';
import { RecordActions } from '../../../../../../../../../../../record-actions';
import { RecordForm } from '../../../../../../../../../../../record-editor';
import { requireUser } from '../../../../../../../../../../../session';

interface Props {
  params: Promise<{
    orgSlug: string;
    initiativeId: string;
    workstreamId: string;
    checkpointId: string;
    checkId: string;
  }>;
}

/** The check of the address, under the checkpoint it belongs to. */
async function load(params: Props['params']) {
  const { orgSlug, initiativeId, workstreamId, checkpointId, checkId } =
    await params;
  const checkpoint = await fetchCheckpoint(orgSlug, checkpointId);
  const check = await fetchCheck(orgSlug, checkId);

  if (
    checkpoint.initiativeId !== initiativeId ||
    checkpoint.workstreamId !== workstreamId ||
    check.checkpointId !== checkpoint.id
  ) {
    notFound();
  }

  return { orgSlug, checkpoint, check };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { checkpoint, check } = await load(params);

  return { title: `${check.title} · ${checkpoint.title}` };
}

export default async function CheckPage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug, checkpoint, check } = await load(params);
  const organization = await fetchOrganization(orgSlug);
  // Only owners and operators may read the members (and change the check).
  const members = canManageInitiatives(organization.role)
    ? await fetchMembers(orgSlug)
    : undefined;
  const back = checkpointHref(
    organization.slug,
    checkpoint.initiativeId,
    checkpoint.workstreamId,
    checkpoint.id,
  );
  const url = `/v1/orgs/${encodeURIComponent(organization.slug)}/readiness-checks/${encodeURIComponent(check.id)}`;
  const owner = ownerText(
    check.ownerUserId,
    user.id,
    members === undefined ? undefined : ownerNamesOf(members),
  );

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={back}>
          {checkpoint.title}
        </NextLink>
      </p>
      <h1>{check.title}</h1>
      <dl className="initiative-facts">
        <dt>Outcome</dt>
        <dd>{outcomeText(check.outcome, check.testedVersion)}</dd>
        {check.testedNote === null ? null : (
          <>
            <dt>What was tested</dt>
            <dd>{check.testedNote}</dd>
          </>
        )}
        {owner === null ? null : (
          <>
            <dt>Ownership</dt>
            <dd>{owner}</dd>
          </>
        )}
      </dl>
      {members === undefined ? null : (
        <>
          <RecordActions
            key={`actions-${check.id}`}
            url={url}
            noun="check"
            backHref={back}
            commands={checkCommands(check.outcome)}
            recorded={check}
          />
          <RecordForm
            key={check.id}
            type="check"
            url={url}
            backHref={back}
            initial={{
              title: check.title,
              ownerUserId: check.ownerUserId ?? '',
              dueDate: '',
            }}
            members={members.map((member) => ({
              userId: member.userId,
              label: `${memberName(member)} (${member.email})`,
            }))}
          />
        </>
      )}
    </main>
  );
}
