import NextLink from 'next/link';

import {
  checkpointHref,
  checkpointStatusLabel,
} from '../../../../../../../../../checkpoint-shared';
import type {
  Dependency,
  DependencyPage,
} from '../../../../../../../../../checkpoints';

const groups = [
  { direction: 'blocked_by', heading: 'Blocked by' },
  { direction: 'blocks', heading: 'Blocks' },
] as const;

function Item({ slug, item }: { slug: string; item: Dependency }) {
  const { checkpoint } = item;

  return (
    <li>
      <p className="initiative-name">
        <NextLink
          className="rg-link"
          href={checkpointHref(
            slug,
            checkpoint.initiativeId,
            checkpoint.workstreamId,
            checkpoint.id,
          )}
        >
          {checkpoint.title}
        </NextLink>
      </p>
      <p>
        {checkpointStatusLabel(checkpoint.status)}
        {checkpoint.dueDate === null ? '' : `, due ${checkpoint.dueDate}`}
      </p>
      <p>
        {checkpoint.initiativeName}, {checkpoint.workstreamName}
      </p>
    </li>
  );
}

/**
 * What blocks a checkpoint and what it blocks, one page, as the API gave it.
 * A completed blocker stays listed, with its status. The other checkpoint may
 * be in another initiative, so each says where it is.
 */
export function DependencyList({
  slug,
  page,
  cursor,
  pageHref,
}: {
  slug: string;
  page: DependencyPage;
  /** The cursor this page was read with; none on the first page. */
  cursor?: string | undefined;
  /** The address of this checkpoint's page, at a cursor. */
  pageHref: (cursor?: string) => string;
}) {
  const { items, nextCursor } = page;

  return (
    <section aria-labelledby="dependencies-heading">
      <h2 id="dependencies-heading">Dependencies</h2>
      {items.length === 0 ? (
        <p>
          {cursor === undefined
            ? 'There are no dependencies.'
            : 'There are no more dependencies.'}
        </p>
      ) : (
        groups.map(({ direction, heading }) => {
          const found = items.filter((item) => item.direction === direction);

          return found.length === 0 ? null : (
            <section key={direction} aria-labelledby={`${direction}-heading`}>
              <h3 id={`${direction}-heading`}>{heading}</h3>
              <ul className="initiative-list">
                {found.map((item) => (
                  <Item key={item.id} slug={slug} item={item} />
                ))}
              </ul>
            </section>
          );
        })
      )}
      {cursor !== undefined || nextCursor !== null ? (
        <nav aria-label="Pages of dependencies">
          {cursor === undefined ? null : (
            <NextLink className="rg-link" href={pageHref()}>
              First page
            </NextLink>
          )}
          {nextCursor === null ? null : (
            <NextLink className="rg-link" href={pageHref(nextCursor)}>
              Next page
            </NextLink>
          )}
        </nav>
      ) : null}
    </section>
  );
}
