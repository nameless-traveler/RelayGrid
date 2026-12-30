import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import { fileSizeText } from '../../../../../../../../../attachment-shared';
import { fetchAttachments } from '../../../../../../../../../attachments';
import { checkpointValuesOf } from '../../../../../../../../../checkpoint-form';
import {
  checkpointHref,
  checkpointStatusLabel,
} from '../../../../../../../../../checkpoint-shared';
import {
  fetchCheckpoint,
  fetchDependencyPage,
} from '../../../../../../../../../checkpoints';
import {
  canManageInitiatives,
  detailHref,
  listHref,
  workstreamHref,
} from '../../../../../../../../../initiative-shared';
import {
  cursorFromSearch,
  fetchInitiative,
} from '../../../../../../../../../initiatives';
import {
  fetchFormerNames,
  fetchMembers,
  memberChoices,
  ownerNamesOf,
} from '../../../../../../../../../members';
import { fetchOrganization } from '../../../../../../../../../organizations';
import { ownerText } from '../../../../../../../../../owners';
import {
  fetchCheckpointReadiness,
  fetchCheckPage,
} from '../../../../../../../../../readiness';
import {
  checkHref,
  checksHref,
  newCheckHref,
  outcomeText,
  reviewTimeText,
} from '../../../../../../../../../readiness-shared';
import { ReadinessSummary } from '../../../../../../../../../readiness-summary';
import { RecordList } from '../../../../../../../../../record-list';
import { requireUser } from '../../../../../../../../../session';
import { fetchWorkstream } from '../../../../../../../../../workstreams';

import { CheckpointForm } from '../checkpoint-form';

import { CheckpointCommands } from './checkpoint-commands';
import { CheckpointFiles } from './checkpoint-files';
import { DependencyList } from './dependency-list';

interface Props {
  params: Promise<{
    orgSlug: string;
    initiativeId: string;
    workstreamId: string;
    checkpointId: string;
  }>;
  searchParams: Promise<{
    after?: string | string[];
    checks?: string | string[];
  }>;
}

/**
 * The checkpoint named by the address. The API finds a checkpoint by its own
 * id, so one that is not in the workstream of the address is not found here.
 */
async function load(params: Props['params']) {
  const { orgSlug, initiativeId, workstreamId, checkpointId } = await params;
  const initiative = await fetchInitiative(orgSlug, initiativeId);
  const workstream = await fetchWorkstream(orgSlug, initiativeId, workstreamId);
  const checkpoint = await fetchCheckpoint(orgSlug, checkpointId);

  if (checkpoint.workstreamId !== workstream.id) {
    notFound();
  }

  return { orgSlug, initiative, workstream, checkpoint };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { checkpoint, workstream } = await load(params);

  return { title: `${checkpoint.title} · ${workstream.name}` };
}

export default async function CheckpointPage({ params, searchParams }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug, initiative, workstream, checkpoint } = await load(params);
  const organization = await fetchOrganization(orgSlug);
  const search = await searchParams;
  const cursor = cursorFromSearch(search.after);
  const checkCursor = cursorFromSearch(search.checks);
  const readiness = await fetchCheckpointReadiness(orgSlug, checkpoint.id);
  const checks = await fetchCheckPage(orgSlug, checkpoint.id, checkCursor);
  const dependencies = await fetchDependencyPage(
    orgSlug,
    checkpoint.id,
    cursor,
  );
  const { items: files, virusScanning } = await fetchAttachments(
    orgSlug,
    checkpoint.id,
  );
  // Only owners and operators may read the members (and change the checkpoint).
  const members = canManageInitiatives(organization.role)
    ? await fetchMembers(orgSlug)
    : undefined;

  const formerNames = members ? await fetchFormerNames(orgSlug) : {};
  const ownerNames =
    members === undefined ? undefined : ownerNamesOf(members, formerNames);
  const place = [
    organization.slug,
    initiative.id,
    workstream.id,
    checkpoint.id,
  ] as const;

  /** The API names the uploader to nobody else (the privacy rule). */
  const addedBy = (userId: string | null) => {
    if (userId === user.id) return ' · added by you';
    if (userId === null || ownerNames === undefined) return '';
    return ` · added by ${ownerNames[userId] ?? 'a former member'}`;
  };

  const here = (next?: string) =>
    checkpointHref(
      organization.slug,
      initiative.id,
      workstream.id,
      checkpoint.id,
      next,
    );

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
      <h1>{checkpoint.title}</h1>
      <dl className="initiative-facts">
        <dt>Status</dt>
        <dd>{checkpointStatusLabel(checkpoint.status)}</dd>
        <dt>Due date</dt>
        <dd>{checkpoint.dueDate ?? 'None'}</dd>
        {/* For these roles the API names no assignee but the visitor. */}
        {members === undefined &&
        checkpoint.assigneeUserIds.includes(user.id) ? (
          <>
            <dt>Assignee</dt>
            <dd>You</dd>
          </>
        ) : null}
      </dl>
      <ReadinessSummary
        slug={organization.slug}
        initiativeId={initiative.id}
        here={checkpoint.id}
        readiness={readiness}
      />
      {members === undefined ? null : (
        <>
          <CheckpointCommands
            slug={organization.slug}
            checkpointId={checkpoint.id}
            status={checkpoint.status}
          />
          <CheckpointForm
            key={checkpoint.id}
            slug={organization.slug}
            initiativeId={initiative.id}
            workstreamId={workstream.id}
            checkpoint={{
              id: checkpoint.id,
              initial: checkpointValuesOf(checkpoint),
            }}
            members={memberChoices(
              members,
              formerNames,
              checkpoint.assigneeUserIds,
            )}
          />
        </>
      )}
      <CheckpointFiles
        key={`files-${checkpoint.id}`}
        slug={organization.slug}
        checkpointId={checkpoint.id}
        files={files.map((file) => ({
          id: file.id,
          name: file.fileName,
          status: file.status,
          facts: `${fileSizeText(file.sizeBytes)} · ${reviewTimeText(file.createdAt)}${addedBy(file.uploadedByUserId)}`,
        }))}
        // A contributor adds only where assigned; the API refuses otherwise.
        canAdd={
          members !== undefined ||
          (organization.role === 'contributor' &&
            checkpoint.assigneeUserIds.includes(user.id))
        }
        canDelete={members !== undefined}
        virusScanning={virusScanning}
      />
      <RecordList
        id="checks"
        heading="Readiness checks"
        noun="readiness check"
        items={checks.items.map((check) => ({
          id: check.id,
          title: check.title,
          href: checkHref(...place, check.id),
          facts: outcomeText(check.outcome, check.testedVersion),
          owner: ownerText(check.ownerUserId, user.id, ownerNames),
        }))}
        newHref={members === undefined ? undefined : newCheckHref(...place)}
        firstHref={checkCursor === undefined ? undefined : checksHref(...place)}
        nextHref={
          checks.nextCursor === null
            ? undefined
            : checksHref(...place, checks.nextCursor)
        }
      />
      <DependencyList
        slug={organization.slug}
        page={dependencies}
        cursor={cursor}
        firstHref={here()}
        nextHref={
          dependencies.nextCursor === null
            ? undefined
            : here(dependencies.nextCursor)
        }
        edit={
          members === undefined
            ? undefined
            : {
                checkpointId: checkpoint.id,
                start: {
                  initiativeId: initiative.id,
                  workstreamId: workstream.id,
                },
              }
        }
      />
    </main>
  );
}
