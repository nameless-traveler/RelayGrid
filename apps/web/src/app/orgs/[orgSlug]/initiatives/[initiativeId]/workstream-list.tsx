import NextLink from 'next/link';

import {
  detailHref,
  newWorkstreamHref,
  workstreamHref,
} from '../../../../../initiative-shared';
import { ownerText } from '../../../../../owners';
import type { WorkstreamPage } from '../../../../../workstreams';

function OwnerLine({ text }: { text: string | null }) {
  return text === null ? null : <p>{text}</p>;
}

/**
 * The workstreams of an initiative, one page, as the API gave it. Ownership is
 * shown as "Owned by you", and as a name only when the page was given names,
 * which it gives owners and operators alone (the API gives a contributor or
 * viewer no one else's owner). Owners and operators get the link to add one.
 */
export function WorkstreamList({
  slug,
  initiativeId,
  userId,
  page,
  cursor,
  ownerNames,
  canAdd,
}: {
  slug: string;
  initiativeId: string;
  userId: string;
  page: WorkstreamPage;
  /** The cursor this page was read with; none on the first page. */
  cursor?: string | undefined;
  ownerNames?: Record<string, string> | undefined;
  canAdd: boolean;
}) {
  const { items, nextCursor } = page;

  return (
    <section aria-labelledby="workstreams-heading">
      <h2 id="workstreams-heading">Workstreams</h2>
      {canAdd ? (
        <p>
          <NextLink
            className="rg-link"
            href={newWorkstreamHref(slug, initiativeId)}
          >
            New workstream
          </NextLink>
        </p>
      ) : null}
      {items.length === 0 ? (
        <p>
          {cursor === undefined
            ? 'There are no workstreams yet.'
            : 'There are no more workstreams.'}
        </p>
      ) : (
        <ul className="initiative-list">
          {items.map((workstream) => (
            <li key={workstream.id}>
              <p className="initiative-name">
                <NextLink
                  className="rg-link"
                  href={workstreamHref(slug, initiativeId, workstream.id)}
                >
                  {workstream.name}
                </NextLink>
              </p>
              <OwnerLine
                text={ownerText(workstream.ownerUserId, userId, ownerNames)}
              />
            </li>
          ))}
        </ul>
      )}
      {cursor !== undefined || nextCursor !== null ? (
        <nav aria-label="Pages of workstreams">
          {cursor === undefined ? null : (
            <NextLink className="rg-link" href={detailHref(slug, initiativeId)}>
              First page
            </NextLink>
          )}
          {nextCursor === null ? null : (
            <NextLink
              className="rg-link"
              href={detailHref(slug, initiativeId, nextCursor)}
            >
              Next page
            </NextLink>
          )}
        </nav>
      ) : null}
    </section>
  );
}
