'use client';

import { Button, FormError } from '@relaygrid/design-system';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import {
  checkpointHref,
  checkpointStatusLabel,
} from '../../../../../../../../../checkpoint-shared';
import type {
  Dependency,
  DependencyPage,
} from '../../../../../../../../../checkpoints';
import {
  failureText,
  outcomeFromResponse,
} from '../../../../../../../../../initiative-form';

import { AddDependency } from './add-dependency';

const groups = [
  { direction: 'blocked_by', heading: 'Blocked by' },
  { direction: 'blocks', heading: 'Blocks' },
] as const;

function Item({
  slug,
  item,
  onRemove,
}: {
  slug: string;
  item: Dependency;
  /** Given when the visitor may remove it. */
  onRemove?: (() => void) | undefined;
}) {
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
      {onRemove === undefined ? null : (
        <Button
          type="button"
          aria-label={`Remove dependency on ${checkpoint.title}`}
          onClick={onRemove}
        >
          Remove
        </Button>
      )}
    </li>
  );
}

/**
 * What blocks a checkpoint and what it blocks, one page, as the API gave it.
 * A completed blocker stays listed, with its status. The other checkpoint may
 * be in another initiative, so each says where it is. With `edit` (owners and
 * operators) each can be removed, and one can be added. A removal is a
 * `DELETE` with no body and so no `content-type`.
 */
export function DependencyList({
  slug,
  page,
  cursor,
  firstHref,
  nextHref,
  edit,
}: {
  slug: string;
  page: DependencyPage;
  /** The cursor this page was read with; none on the first page. */
  cursor?: string | undefined;
  firstHref: string;
  nextHref?: string | undefined;
  edit?:
    | {
        checkpointId: string;
        start: { initiativeId: string; workstreamId: string };
      }
    | undefined;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const { items } = page;

  // The pressed button goes away with its item, so the message takes focus.
  useEffect(() => {
    if (problem !== undefined) {
      alert.current?.focus();
    } else if (notice !== undefined) {
      status.current?.focus();
    }
  }, [problem, notice]);

  async function remove(id: string) {
    if (sending) {
      return;
    }

    setSending(true);
    setNotice(undefined);
    setProblem(undefined);

    try {
      const response = await fetch(
        `/v1/orgs/${encodeURIComponent(slug)}/dependencies/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      );

      if (response.status === 204 || response.status === 404) {
        setNotice(
          response.status === 204
            ? 'Dependency removed.'
            : 'That dependency was already removed.',
        );
        router.refresh();
        return;
      }

      const outcome = await outcomeFromResponse(response, 200);

      if (outcome.kind === 'signed_out') {
        router.replace('/sign-in');
      } else {
        setProblem(
          failureText(
            outcome.kind === 'failed' ? outcome.failure : 'unavailable',
          ),
        );
      }
    } catch {
      setProblem(failureText('unavailable'));
    } finally {
      setSending(false);
    }
  }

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
                  <Item
                    key={item.id}
                    slug={slug}
                    item={item}
                    onRemove={
                      edit === undefined ? undefined : () => remove(item.id)
                    }
                  />
                ))}
              </ul>
            </section>
          );
        })
      )}
      {edit === undefined ? null : (
        <>
          {problem !== undefined ? (
            <FormError ref={alert} tabIndex={-1}>
              {problem}
            </FormError>
          ) : null}
          <p role="status" tabIndex={-1} ref={status}>
            {notice}
          </p>
          <AddDependency slug={slug} {...edit} />
        </>
      )}
      {cursor !== undefined || nextHref !== undefined ? (
        <nav aria-label="Pages of dependencies">
          {cursor === undefined ? null : (
            <NextLink className="rg-link" href={firstHref}>
              First page
            </NextLink>
          )}
          {nextHref === undefined ? null : (
            <NextLink className="rg-link" href={nextHref}>
              Next page
            </NextLink>
          )}
        </nav>
      ) : null}
    </section>
  );
}
