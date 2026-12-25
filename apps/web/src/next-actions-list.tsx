import NextLink from 'next/link';

import { checkpointHref } from './checkpoint-shared';
import { detailHref } from './initiative-shared';
import type { NextAction, NextActions } from './next-actions';
import { checkHref, decisionHref, reasonText } from './readiness-shared';
import { recordHref } from './readiness-summary';

/** In the order the API lists them. What puts an item in one is the API's rule. */
const groups: readonly {
  group: NextAction['group'];
  title: string;
  means: string;
}[] = [
  {
    group: 'attention',
    title: 'Needs attention',
    means: 'Past due, a failed check, or a cancelled dependency.',
  },
  { group: 'due_soon', title: 'Due soon', means: 'Due within 7 days.' },
  { group: 'ready', title: 'Ready', means: 'Open, and not urgent.' },
  {
    group: 'waiting',
    title: 'Waiting',
    means: 'These depend on checkpoints that are not finished.',
  },
];

/** Why the item is this member's. */
function whyText({ kind, because }: NextAction): string {
  const kinds = {
    checkpoint: 'Checkpoint',
    readiness_check: 'Readiness check',
    decision: 'Decision',
  };

  return `${kinds[kind]} · ${
    because === 'assigned_to_you' ? 'assigned to you' : 'you own it'
  }`;
}

function itemHref(slug: string, item: NextAction): string {
  const { kind, id, initiative, checkpoint } = item;

  // Only a decision is on no checkpoint.
  if (checkpoint === null) return decisionHref(slug, initiative.id, id);

  const place = [
    slug,
    initiative.id,
    checkpoint.workstreamId,
    checkpoint.id,
  ] as const;

  return kind === 'checkpoint'
    ? checkpointHref(...place)
    : checkHref(...place, id);
}

/**
 * The queue as the API gave it: each item with why it is the member's, where
 * it is, when it is due, and what holds it back.
 */
export function NextActionsList({
  slug,
  queue,
}: {
  slug: string;
  queue: NextActions;
}) {
  const { items, moreItems, asOf } = queue;
  const entry = (item: NextAction) => {
    const { checkpoint, initiative } = item;

    return (
      <li key={`${item.kind}-${item.id}`}>
        <p className="initiative-name">
          <NextLink className="rg-link" href={itemHref(slug, item)}>
            {item.title}
          </NextLink>
        </p>
        <p>{whyText(item)}</p>
        <p>
          In{' '}
          <NextLink className="rg-link" href={detailHref(slug, initiative.id)}>
            {initiative.name}
          </NextLink>
          {item.kind === 'readiness_check' && checkpoint !== null ? (
            <>
              , on{' '}
              <NextLink
                className="rg-link"
                href={checkpointHref(
                  slug,
                  initiative.id,
                  checkpoint.workstreamId,
                  checkpoint.id,
                )}
              >
                {checkpoint.title}
              </NextLink>
            </>
          ) : null}
        </p>
        <p>{item.dueDate === null ? 'No due date' : `Due ${item.dueDate}`}</p>
        {item.reasons.length === 0 ? null : (
          <ul className="readiness-reasons" aria-label="Reasons">
            {item.reasons.map((reason) => {
              const href = recordHref(slug, initiative.id, item.id, reason);

              return (
                <li key={`${reason.code}-${reason.record.id}`}>
                  {reasonText(reason.code)}:{' '}
                  {href === undefined ? (
                    reason.record.title
                  ) : (
                    <NextLink className="rg-link" href={href}>
                      {reason.record.title}
                    </NextLink>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {item.moreReasons === 0 ? null : (
          <p>And {item.moreReasons} more reasons.</p>
        )}
      </li>
    );
  };

  return (
    <>
      <p>Your own open work, as of {asOf} (UTC).</p>
      {items.length === 0 ? (
        <p>Nothing is assigned to you or owned by you that is still open.</p>
      ) : null}
      {groups.map(({ group, title, means }) => {
        const found = items.filter((item) => item.group === group);

        return found.length === 0 ? null : (
          <section key={group} aria-labelledby={`group-${group}`}>
            <h2 id={`group-${group}`}>{title}</h2>
            <p>{means}</p>
            <ul className="initiative-list">{found.map(entry)}</ul>
          </section>
        );
      })}
      {moreItems === 0 ? null : (
        <p>{moreItems} more, less pressing, are not listed.</p>
      )}
    </>
  );
}
