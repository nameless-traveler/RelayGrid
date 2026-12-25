import NextLink from 'next/link';

import { checkpointHref } from './checkpoint-shared';
import type { CheckpointReadiness, InitiativeReadiness } from './readiness';
import {
  checkHref,
  checkpointByIdHref,
  checkpointCountsText,
  decisionHref,
  levelLabel,
  reasonText,
  testingText,
} from './readiness-shared';

type Reason = CheckpointReadiness['reasons'][number];

/** Where a reason's record is, or nothing for the record whose page this is. */
export function recordHref(
  slug: string,
  initiativeId: string,
  here: string,
  { record, checkpoint }: Reason,
): string | undefined {
  if (record.id === here) {
    return undefined;
  }

  switch (record.type) {
    case 'readiness_check':
      return checkpoint === null
        ? undefined
        : checkHref(
            slug,
            initiativeId,
            checkpoint.workstreamId,
            checkpoint.id,
            record.id,
          );
    case 'decision':
      return decisionHref(slug, initiativeId, record.id);
    case 'checkpoint':
      return record.id === checkpoint?.id
        ? checkpointHref(
            slug,
            initiativeId,
            checkpoint.workstreamId,
            checkpoint.id,
          )
        : checkpointByIdHref(slug, record.id);
    case 'initiative':
      return undefined;
  }
}

/**
 * The API's answer as it came: the level, the counts, and each reason with a
 * link to the record behind it. `here` is the id of the record whose page
 * this is; the initiative's page also says which checkpoint a reason holds
 * back.
 */
export function ReadinessSummary({
  slug,
  initiativeId,
  here,
  readiness,
}: {
  slug: string;
  initiativeId: string;
  here: string;
  readiness: CheckpointReadiness | InitiativeReadiness;
}) {
  const { level, asOf, reasons, moreReasons } = readiness;

  return (
    <section aria-labelledby="readiness-heading">
      <h2 id="readiness-heading">Readiness</h2>
      <p>
        <strong>{levelLabel(level)}</strong> as of {asOf} (UTC)
      </p>
      <p>
        {'checks' in readiness
          ? testingText(readiness.checks)
          : checkpointCountsText(readiness.checkpoints)}
      </p>
      {reasons.length === 0 ? null : (
        <ul className="readiness-reasons" aria-label="Reasons">
          {reasons.map((reason) => {
            const href = recordHref(slug, initiativeId, here, reason);
            const held = reason.checkpoint;

            return (
              <li key={`${reason.code}-${reason.record.id}-${held?.id ?? ''}`}>
                {reasonText(reason.code)}:{' '}
                {href === undefined ? (
                  reason.record.title
                ) : (
                  <NextLink className="rg-link" href={href}>
                    {reason.record.title}
                  </NextLink>
                )}
                {held === null ||
                held.id === here ||
                held.id === reason.record.id ? null : (
                  <>
                    {' '}
                    (holds back{' '}
                    <NextLink
                      className="rg-link"
                      href={checkpointHref(
                        slug,
                        initiativeId,
                        held.workstreamId,
                        held.id,
                      )}
                    >
                      {held.title}
                    </NextLink>
                    )
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {moreReasons === 0 ? null : <p>{moreReasons} more are not listed.</p>}
    </section>
  );
}
