import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import { checkpointHref } from '../../../../../../../../../../../checkpoint-shared';
import { fetchCheckpoint } from '../../../../../../../../../../../checkpoints';
import { canManageInitiatives } from '../../../../../../../../../../../initiative-shared';
import { cursorFromSearch } from '../../../../../../../../../../../initiatives';
import {
  fetchFormerNames,
  fetchMembers,
  memberChoices,
  ownerNamesOf,
} from '../../../../../../../../../../../members';
import { fetchOrganization } from '../../../../../../../../../../../organizations';
import { ownerText } from '../../../../../../../../../../../owners';
import {
  fetchCheck,
  fetchCheckReviews,
} from '../../../../../../../../../../../readiness';
import {
  checkCommands,
  checkHref,
  outcomeText,
  reviewerText,
  reviewText,
  reviewTimeText,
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
  searchParams: Promise<{ reviews?: string | string[] }>;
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

export default async function CheckPage({ params, searchParams }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  const user = await requireUser();

  const { orgSlug, checkpoint, check } = await load(params);
  const organization = await fetchOrganization(orgSlug);
  // Only owners and operators may read the members (and change the check).
  const manages = canManageInitiatives(organization.role);
  const members = manages ? await fetchMembers(orgSlug) : undefined;
  const formerNames = manages ? await fetchFormerNames(orgSlug) : {};
  // A contributor records the result of a check they own, which is the only
  // owner the API shows them.
  const tests =
    organization.role === 'contributor' && check.ownerUserId === user.id;
  const cursor = cursorFromSearch((await searchParams).reviews);
  const reviews = await fetchCheckReviews(orgSlug, check.id, cursor);
  const page = checkHref(
    organization.slug,
    checkpoint.initiativeId,
    checkpoint.workstreamId,
    checkpoint.id,
    check.id,
  );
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
    members === undefined ? undefined : ownerNamesOf(members, formerNames),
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
      {manages || tests ? (
        <RecordActions
          key={`actions-${check.id}`}
          url={url}
          noun="check"
          backHref={back}
          commands={checkCommands(check.outcome).filter(
            (command) => manages || command.records,
          )}
          updatedAt={check.updatedAt}
          canDelete={manages}
        />
      ) : null}
      {members === undefined ? null : (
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
          members={memberChoices(members, formerNames, [check.ownerUserId])}
        />
      )}
      <h2 id="reviews">Review history</h2>
      {reviews.items.length === 0 ? (
        <p>
          {cursor === undefined
            ? 'Nobody has reviewed this check yet.'
            : 'There are no earlier reviews.'}
        </p>
      ) : (
        <ol className="initiative-list" aria-labelledby="reviews">
          {reviews.items.map((review) => (
            <li key={review.id}>
              <p>{reviewText(review.action, review.testedVersion)}</p>
              {review.title === null || review.title === check.title ? null : (
                <p>Titled then: {review.title}</p>
              )}
              {review.testedNote === null ? null : <p>{review.testedNote}</p>}
              <p>
                {reviewerText(review.reviewer, manages, formerNames)},{' '}
                <time dateTime={review.createdAt}>
                  {reviewTimeText(review.createdAt)}
                </time>
              </p>
            </li>
          ))}
        </ol>
      )}
      {cursor === undefined ? null : (
        <p>
          <NextLink className="rg-link" href={page}>
            Latest reviews
          </NextLink>
        </p>
      )}
      {reviews.nextCursor === null ? null : (
        <p>
          <NextLink
            className="rg-link"
            href={`${page}?reviews=${encodeURIComponent(reviews.nextCursor)}`}
          >
            Earlier reviews
          </NextLink>
        </p>
      )}
    </main>
  );
}
