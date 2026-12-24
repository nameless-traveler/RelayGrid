import NextLink from 'next/link';

export interface RecordItem {
  id: string;
  title: string;
  href: string;
  /** The outcome or state, and the due date, in words. */
  facts: string;
  /** Who owns it, when the visitor may know. */
  owner: string | null;
}

/** One page of a record's checks or decisions, as the API ordered them. */
export function RecordList({
  id,
  heading,
  noun,
  items,
  newHref,
  firstHref,
  nextHref,
}: {
  /** Used for the heading's element id and the paging links. */
  id: 'checks' | 'decisions';
  heading: string;
  noun: string;
  items: readonly RecordItem[];
  /** Given to owners and operators. */
  newHref?: string | undefined;
  /** Given when this is not the first page. */
  firstHref?: string | undefined;
  nextHref?: string | undefined;
}) {
  return (
    <section aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>{heading}</h2>
      {newHref === undefined ? null : (
        <p>
          <NextLink className="rg-link" href={newHref}>
            New {noun}
          </NextLink>
        </p>
      )}
      {items.length === 0 ? (
        <p>
          {firstHref === undefined
            ? `There are no ${noun}s yet.`
            : `There are no more ${noun}s.`}
        </p>
      ) : (
        <ul className="initiative-list">
          {items.map((item) => (
            <li key={item.id}>
              <p className="initiative-name">
                <NextLink className="rg-link" href={item.href}>
                  {item.title}
                </NextLink>
              </p>
              <p>{item.facts}</p>
              {item.owner === null ? null : <p>{item.owner}</p>}
            </li>
          ))}
        </ul>
      )}
      {firstHref === undefined && nextHref === undefined ? null : (
        <nav aria-label={`Pages of ${id}`}>
          {firstHref === undefined ? null : (
            <NextLink className="rg-link" href={firstHref}>
              First {id}
            </NextLink>
          )}
          {nextHref === undefined ? null : (
            <NextLink className="rg-link" href={nextHref}>
              More {id}
            </NextLink>
          )}
        </nav>
      )}
    </section>
  );
}
