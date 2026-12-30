import type { Metadata } from 'next';
import NextLink from 'next/link';

import {
  canManageInitiatives,
  listHref,
} from '../../../../../initiative-shared';
import { cursorFromSearch, fetchInitiative } from '../../../../../initiatives';
import { mapHref } from '../../../../../map-filters';
import {
  fetchFormerNames,
  fetchMembers,
  memberChoices,
  ownerNamesOf,
} from '../../../../../members';
import { fetchOrganization } from '../../../../../organizations';
import { ownerText } from '../../../../../owners';
import {
  fetchDecisionPage,
  fetchInitiativeReadiness,
} from '../../../../../readiness';
import {
  decisionHref,
  decisionsHref,
  decisionStateLabel,
  newDecisionHref,
} from '../../../../../readiness-shared';
import { ReadinessSummary } from '../../../../../readiness-summary';
import { RecordList } from '../../../../../record-list';
import { requireUser } from '../../../../../session';
import { fetchWorkstreamPage } from '../../../../../workstreams';

import { EditInitiativeForm } from './edit-initiative-form';
import { valuesOf } from './edit-initiative';
import { InitiativeDetails } from './initiative-details';
import { WorkstreamList } from './workstream-list';

interface Props {
  params: Promise<{ orgSlug: string; initiativeId: string }>;
  searchParams: Promise<{
    after?: string | string[];
    decisions?: string | string[];
  }>;
}

export async function generateMetadata({
  params,
}: Pick<Props, 'params'>): Promise<Metadata> {
  const { orgSlug, initiativeId } = await params;
  const organization = await fetchOrganization(orgSlug);
  const initiative = await fetchInitiative(orgSlug, initiativeId);

  return { title: `${initiative.name} · ${organization.name}` };
}

export default async function InitiativePage({ params, searchParams }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug, initiativeId } = await params;
  const organization = await fetchOrganization(orgSlug);
  const initiative = await fetchInitiative(orgSlug, initiativeId);
  const search = await searchParams;
  const cursor = cursorFromSearch(search.after);
  const decisionCursor = cursorFromSearch(search.decisions);
  const readiness = await fetchInitiativeReadiness(orgSlug, initiativeId);
  const decisions = await fetchDecisionPage(
    orgSlug,
    initiativeId,
    decisionCursor,
  );
  const workstreams = await fetchWorkstreamPage(orgSlug, initiativeId, cursor);
  // Only owners and operators may read the members (and change the initiative).
  const members = canManageInitiatives(organization.role)
    ? await fetchMembers(orgSlug)
    : undefined;
  const formerNames = members ? await fetchFormerNames(orgSlug) : {};
  const ownerNames =
    members === undefined ? undefined : ownerNamesOf(members, formerNames);

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={listHref(organization.slug)}>
          Initiatives
        </NextLink>
      </p>
      <h1>{initiative.name}</h1>
      <p>
        <NextLink
          className="rg-link"
          href={mapHref(organization.slug, initiative.id)}
        >
          Delivery map
        </NextLink>
      </p>
      <ReadinessSummary
        slug={organization.slug}
        initiativeId={initiative.id}
        here={initiative.id}
        readiness={readiness}
      />
      {members === undefined ? (
        <InitiativeDetails initiative={initiative} userId={user.id} />
      ) : (
        <EditInitiativeForm
          slug={organization.slug}
          initiativeId={initiative.id}
          initial={valuesOf(initiative)}
          members={memberChoices(members, formerNames, [
            initiative.ownerUserId,
          ])}
        />
      )}
      <WorkstreamList
        slug={organization.slug}
        initiativeId={initiative.id}
        userId={user.id}
        page={workstreams}
        cursor={cursor}
        ownerNames={ownerNames}
        canAdd={members !== undefined}
      />
      <RecordList
        id="decisions"
        heading="Decisions"
        noun="decision"
        items={decisions.items.map((decision) => ({
          id: decision.id,
          title: decision.title,
          href: decisionHref(organization.slug, initiative.id, decision.id),
          facts: `${decisionStateLabel(decision.state)}${decision.dueDate === null ? '' : `, due ${decision.dueDate}`}`,
          owner: ownerText(decision.ownerUserId, user.id, ownerNames),
        }))}
        newHref={
          members === undefined
            ? undefined
            : newDecisionHref(organization.slug, initiative.id)
        }
        firstHref={
          decisionCursor === undefined
            ? undefined
            : decisionsHref(organization.slug, initiative.id)
        }
        nextHref={
          decisions.nextCursor === null
            ? undefined
            : decisionsHref(
                organization.slug,
                initiative.id,
                decisions.nextCursor,
              )
        }
      />
    </main>
  );
}
