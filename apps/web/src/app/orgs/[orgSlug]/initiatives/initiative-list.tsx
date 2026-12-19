import NextLink from 'next/link';

import type { InitiativePage } from '../../../../initiatives';
import { ownerText } from '../../../../owners';
import {
  detailHref,
  listHref,
  statusLabel,
} from '../../../../initiative-shared';

type Initiative = InitiativePage['items'][number];

function Schedule({
  startDate,
  dueDate,
}: Pick<Initiative, 'startDate' | 'dueDate'>) {
  if (startDate === null && dueDate === null) {
    return <>No dates set</>;
  }

  return (
    <>
      {startDate === null ? null : (
        <>
          Starts <time dateTime={startDate}>{startDate}</time>
        </>
      )}
      {startDate !== null && dueDate !== null ? ' · ' : null}
      {dueDate === null ? null : (
        <>
          Due <time dateTime={dueDate}>{dueDate}</time>
        </>
      )}
    </>
  );
}

/**
 * One page of initiatives, as the API gave it. Ownership is shown only as
 * "Owned by you": the API gives a contributor or viewer no one else's owner,
 * and names of members are for owners and operators, who have no screen to
 * read them on yet.
 */
export function InitiativeList({
  slug,
  userId,
  page,
  cursor,
  ownerNames,
}: {
  slug: string;
  userId: string;
  page: InitiativePage;
  /** The cursor this page was read with; none on the first page. */
  cursor?: string | undefined;
  /** Names by user id, for owners and operators only, who alone may read them. */
  ownerNames?: Record<string, string> | undefined;
}) {
  const { items, nextCursor } = page;
  const owner = (ownerUserId: string | null) => {
    const text = ownerText(ownerUserId, userId, ownerNames);

    return text === null ? null : ` · ${text}`;
  };

  return (
    <>
      {items.length === 0 ? (
        <p>
          {cursor === undefined
            ? 'There are no initiatives yet.'
            : 'There are no more initiatives.'}
        </p>
      ) : (
        <ul className="initiative-list">
          {items.map((initiative) => (
            <li key={initiative.id}>
              <p className="initiative-name">
                <NextLink
                  className="rg-link"
                  href={detailHref(slug, initiative.id)}
                >
                  {initiative.name}
                </NextLink>
              </p>
              <p>
                {statusLabel(initiative.status)} ·{' '}
                <Schedule
                  startDate={initiative.startDate}
                  dueDate={initiative.dueDate}
                />
                {owner(initiative.ownerUserId)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {cursor !== undefined || nextCursor !== null ? (
        <nav aria-label="Pages of initiatives">
          {cursor === undefined ? null : (
            <NextLink className="rg-link" href={listHref(slug)}>
              First page
            </NextLink>
          )}
          {nextCursor === null ? null : (
            <NextLink className="rg-link" href={listHref(slug, nextCursor)}>
              Next page
            </NextLink>
          )}
        </nav>
      ) : null}
    </>
  );
}
