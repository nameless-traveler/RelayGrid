import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import {
  canManageInitiatives,
  detailHref,
} from '../../../../../../../initiative-shared';
import { fetchInitiative } from '../../../../../../../initiatives';
import {
  fetchFormerNames,
  fetchMembers,
  memberChoices,
  ownerNamesOf,
} from '../../../../../../../members';
import { fetchOrganization } from '../../../../../../../organizations';
import { ownerText } from '../../../../../../../owners';
import { fetchDecision } from '../../../../../../../readiness';
import {
  decisionCommandsFor,
  decisionStateLabel,
} from '../../../../../../../readiness-shared';
import { RecordActions } from '../../../../../../../record-actions';
import { RecordForm } from '../../../../../../../record-editor';
import { requireUser } from '../../../../../../../session';

interface Props {
  params: Promise<{
    orgSlug: string;
    initiativeId: string;
    decisionId: string;
  }>;
}

/** The decision of the address, under the initiative it belongs to. */
async function load(params: Props['params']) {
  const { orgSlug, initiativeId, decisionId } = await params;
  const initiative = await fetchInitiative(orgSlug, initiativeId);
  const decision = await fetchDecision(orgSlug, decisionId);

  if (decision.initiativeId !== initiative.id) {
    notFound();
  }

  return { orgSlug, initiative, decision };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { initiative, decision } = await load(params);

  return { title: `${decision.title} · ${initiative.name}` };
}

export default async function DecisionPage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug, initiative, decision } = await load(params);
  const organization = await fetchOrganization(orgSlug);
  // Only owners and operators may read the members (and change the decision).
  const members = canManageInitiatives(organization.role)
    ? await fetchMembers(orgSlug)
    : undefined;
  const formerNames = members ? await fetchFormerNames(orgSlug) : {};
  const back = detailHref(organization.slug, initiative.id);
  const url = `/v1/orgs/${encodeURIComponent(organization.slug)}/decisions/${encodeURIComponent(decision.id)}`;
  const owner = ownerText(
    decision.ownerUserId,
    user.id,
    members === undefined ? undefined : ownerNamesOf(members, formerNames),
  );

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={back}>
          {initiative.name}
        </NextLink>
      </p>
      <h1>{decision.title}</h1>
      <dl className="initiative-facts">
        <dt>State</dt>
        <dd>{decisionStateLabel(decision.state)}</dd>
        <dt>Due date</dt>
        <dd>{decision.dueDate ?? 'None'}</dd>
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
            key={`actions-${decision.id}`}
            url={url}
            noun="decision"
            backHref={back}
            commands={decisionCommandsFor(decision.state)}
            updatedAt={decision.updatedAt}
          />
          <RecordForm
            key={decision.id}
            type="decision"
            url={url}
            backHref={back}
            initial={{
              title: decision.title,
              ownerUserId: decision.ownerUserId ?? '',
              dueDate: decision.dueDate ?? '',
            }}
            members={memberChoices(members, formerNames, [
              decision.ownerUserId,
            ])}
          />
        </>
      )}
    </main>
  );
}
