'use client';

import { Button, FormError } from '@relaygrid/design-system';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { checkpointHref } from './checkpoint-shared';
import { failureText, type Failure } from './initiative-form';
import type {
  Inbox,
  Notification,
  NotificationPreferences,
} from './notifications';
import { checkHref, decisionHref } from './readiness-shared';
import { useEditedRecord } from './edited-record';

const api = (slug: string) => `/v1/orgs/${encodeURIComponent(slug)}`;

/** What happened, in words; anything unnamed is still a change. */
function headline({ reason, eventType, subject }: Notification): string {
  if (reason === 'blocker_finished') {
    return 'Something your checkpoint was waiting on is finished';
  }

  if (reason === 'blocker_cancelled') {
    return 'Something your checkpoint was waiting on was cancelled';
  }

  // Who has the work now is not said: that is not theirs to learn.
  if (reason === 'unassigned') {
    return 'You were taken off a checkpoint';
  }

  if (reason === 'no_longer_owner') {
    return subject.kind === 'decision'
      ? 'You no longer own a decision'
      : 'You no longer own a readiness check';
  }

  const nouns = {
    checkpoint: 'Your checkpoint',
    readiness_check: 'Your readiness check',
    decision: 'Your decision',
  };
  const happened: Record<string, string> = {
    'checkpoint.created': 'was created',
    'checkpoint.updated': 'was changed',
    'checkpoint.started': 'was started',
    'checkpoint.completed': 'was completed',
    'checkpoint.reopened': 'was reopened',
    'checkpoint.cancelled': 'was cancelled',
    'dependency.added': 'now waits on another checkpoint',
    'dependency.removed': 'no longer waits on one of its dependencies',
    'readiness_check.created': 'was added',
    'readiness_check.updated': 'was changed',
    'readiness_check.passed': 'was marked passed',
    'readiness_check.failed': 'was marked failed',
    'readiness_check.reset': 'was reset',
    'readiness_check.deleted': 'was deleted',
    'decision.created': 'was added',
    'decision.updated': 'was changed',
    'decision.decided': 'was decided',
    'decision.cancelled': 'was cancelled',
    'decision.reopened': 'was reopened',
    'decision.deleted': 'was deleted',
  };

  return `${nouns[subject.kind]} ${happened[eventType] ?? 'was changed'}`;
}

/** Where its subject is now; undefined once it is deleted. */
function subjectHref(
  slug: string,
  { subject }: Notification,
): string | undefined {
  const { kind, id, place } = subject;

  if (place === null) return undefined;

  const { initiativeId, workstreamId, checkpointId } = place;

  if (workstreamId === null || checkpointId === null) {
    return decisionHref(slug, initiativeId, id);
  }

  const where = [slug, initiativeId, workstreamId, checkpointId] as const;

  return kind === 'checkpoint'
    ? checkpointHref(...where)
    : checkHref(...where, id);
}

/**
 * Sends a change and reads the page again; says what went wrong otherwise. The
 * message takes focus, since the button pressed may go away.
 */
function useChange() {
  const router = useRouter();
  const [failure, setFailure] = useState<Failure | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) alert.current?.focus();
    else if (notice !== undefined) message.current?.focus();
  }, [failure, notice]);

  async function change(url: string, init: RequestInit, done: string) {
    if (sending) return;

    setSending(true);
    setFailure(undefined);
    setNotice(undefined);

    try {
      const response = await fetch(url, init);

      if (response.status === 200 || response.status === 204) {
        setNotice(done);
        router.refresh();
      } else if (response.status === 401) {
        router.replace('/sign-in');
      } else {
        setFailure(
          response.status === 404
            ? 'not_found'
            : response.status === 429
              ? 'too_many_requests'
              : 'unavailable',
        );
      }
    } catch {
      setFailure('unavailable');
    } finally {
      setSending(false);
    }
  }

  const report = (
    <>
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failureText(failure)}
        </FormError>
      ) : null}
      {/* Always present, so a screen reader hears the text when it is put in. */}
      <p role="status" tabIndex={-1} ref={message}>
        {notice}
      </p>
    </>
  );

  return { change, report };
}

const json = (method: string, body: object): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** One page of notifications, with what marks them read. */
export function InboxList({ slug, inbox }: { slug: string; inbox: Inbox }) {
  const { change, report } = useChange();
  const { items, unread, readAllMarker } = inbox;

  return (
    <>
      <p>{unread === 0 ? 'Nothing unread.' : `${unread} unread.`}</p>
      {unread === 0 ? null : (
        <Button
          type="button"
          onClick={() =>
            change(
              `${api(slug)}/notifications/read-all`,
              json('POST', { upTo: readAllMarker }),
              'Marked all as read.',
            )
          }
        >
          Mark all as read
        </Button>
      )}
      {report}
      {items.length === 0 ? (
        <p>You have no notifications.</p>
      ) : (
        <ul className="initiative-list">
          {items.map((item) => {
            const href = subjectHref(slug, item);
            const title = item.subject.title ?? 'A deleted record';
            const when = `${item.createdAt.slice(0, 16).replace('T', ' ')} UTC`;

            return (
              <li key={item.id}>
                <p>
                  {item.readAt === null ? <strong>New · </strong> : null}
                  {headline(item)}
                </p>
                <p className="initiative-name">
                  {href === undefined ? (
                    title
                  ) : (
                    <NextLink className="rg-link" href={href}>
                      {title}
                    </NextLink>
                  )}
                </p>
                <p>{when}</p>
                {item.readAt === null ? (
                  <Button
                    type="button"
                    // Several can be about one record; each needs its own name.
                    aria-label={`Mark as read: ${headline(item)}, ${title}, ${when}`}
                    onClick={() =>
                      change(
                        `${api(slug)}/notifications/${encodeURIComponent(item.id)}/read`,
                        { method: 'POST' },
                        'Marked as read.',
                      )
                    }
                  >
                    Mark as read
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

const choices: readonly [
  Exclude<keyof NotificationPreferences, 'email'>,
  string,
][] = [
  ['assigned', 'Changes to checkpoints assigned to me'],
  ['owner', 'Changes to readiness checks and decisions I own'],
  [
    'blockerFinished',
    'When something my checkpoint waits on is finished or cancelled',
  ],
];

/** Which notifications the member wants from now on. */
export function NotificationChoicesForm({
  slug,
  preferences,
}: {
  slug: string;
  preferences: NotificationPreferences;
}) {
  const { change, report } = useChange();
  const { values, setValues } = useEditedRecord(preferences);

  function save(event: FormEvent) {
    event.preventDefault();
    void change(
      `${api(slug)}/notification-preferences`,
      json('PATCH', values),
      'Choices saved.',
    );
  }

  return (
    <form onSubmit={save}>
      <fieldset className="assignees">
        <legend>Notify me about</legend>
        {choices.map(([name, label]) => (
          <label key={name}>
            <input
              type="checkbox"
              checked={values[name]}
              onChange={(event) =>
                setValues({ ...values, [name]: event.target.checked })
              }
            />
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset className="assignees">
        <legend>By email</legend>
        <label>
          <input
            type="checkbox"
            aria-describedby="never-emailed"
            checked={values.email}
            onChange={(event) =>
              setValues({ ...values, email: event.target.checked })
            }
          />
          Also email me these
        </label>
        <p id="never-emailed">
          Being taken off work, or something you wait on being cancelled, is
          never emailed.
        </p>
      </fieldset>
      <p>This applies to notifications sent from now on.</p>
      <Button type="submit">Save choices</Button>
      {report}
    </form>
  );
}
