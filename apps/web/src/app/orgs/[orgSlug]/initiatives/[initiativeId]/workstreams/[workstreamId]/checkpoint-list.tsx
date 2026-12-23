import NextLink from 'next/link';

import {
  checkpointHref,
  checkpointsHref,
  checkpointStatusLabel,
  newCheckpointHref,
} from '../../../../../../../checkpoint-shared';
import type { CheckpointPage } from '../../../../../../../checkpoints';

/**
 * The checkpoints of a workstream, one page, by due date, as the API gave it.
 * Owners and operators get the link to add one.
 */
export function CheckpointList({
  slug,
  initiativeId,
  workstreamId,
  page,
  cursor,
  canAdd,
}: {
  slug: string;
  initiativeId: string;
  workstreamId: string;
  page: CheckpointPage;
  /** The cursor this page was read with; none on the first page. */
  cursor?: string | undefined;
  canAdd: boolean;
}) {
  const { items, nextCursor } = page;

  return (
    <section aria-labelledby="checkpoints-heading">
      <h2 id="checkpoints-heading">Checkpoints</h2>
      {canAdd ? (
        <p>
          <NextLink
            className="rg-link"
            href={newCheckpointHref(slug, initiativeId, workstreamId)}
          >
            New checkpoint
          </NextLink>
        </p>
      ) : null}
      {items.length === 0 ? (
        <p>
          {cursor === undefined
            ? 'There are no checkpoints yet.'
            : 'There are no more checkpoints.'}
        </p>
      ) : (
        <ul className="initiative-list">
          {items.map((checkpoint) => (
            <li key={checkpoint.id}>
              <p className="initiative-name">
                <NextLink
                  className="rg-link"
                  href={checkpointHref(
                    slug,
                    initiativeId,
                    workstreamId,
                    checkpoint.id,
                  )}
                >
                  {checkpoint.title}
                </NextLink>
              </p>
              <p>
                {checkpointStatusLabel(checkpoint.status)}
                {checkpoint.dueDate === null
                  ? ''
                  : `, due ${checkpoint.dueDate}`}
              </p>
            </li>
          ))}
        </ul>
      )}
      {cursor !== undefined || nextCursor !== null ? (
        <nav aria-label="Pages of checkpoints">
          {cursor === undefined ? null : (
            <NextLink
              className="rg-link"
              href={checkpointsHref(slug, initiativeId, workstreamId)}
            >
              First page
            </NextLink>
          )}
          {nextCursor === null ? null : (
            <NextLink
              className="rg-link"
              href={checkpointsHref(
                slug,
                initiativeId,
                workstreamId,
                nextCursor,
              )}
            >
              Next page
            </NextLink>
          )}
        </nav>
      ) : null}
    </section>
  );
}
