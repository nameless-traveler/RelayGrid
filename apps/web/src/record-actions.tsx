'use client';

import { Button, FormError } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import {
  failureText,
  outcomeFromResponse,
  type Failure,
} from './initiative-form';
import type { Command } from './readiness-shared';

const stale =
  'This changed since the page was loaded. It now shows the latest.';

/**
 * The buttons that change a check's outcome or a decision's state, and the one
 * that deletes it, which asks a second time. Each request has no body and so
 * no `content-type`. The message takes focus, since the button pressed may go
 * away, and the page is read again.
 */
export function RecordActions({
  url,
  noun,
  backHref,
  commands,
}: {
  /** The API's address of the record. */
  url: string;
  noun: string;
  /** Where to go once it is deleted. */
  backHref: string;
  commands: readonly Command[];
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | undefined>();
  const [failure, setFailure] = useState<Failure | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (failure !== undefined) {
      alert.current?.focus();
    } else if (notice !== undefined) {
      message.current?.focus();
    }
  }, [failure, notice]);

  useEffect(() => {
    if (confirming) {
      confirm.current?.focus();
    }
  }, [confirming]);

  async function send(command: Command | 'delete') {
    if (sending) {
      return;
    }

    setSending(true);
    setNotice(undefined);
    setFailure(undefined);

    try {
      const response =
        command === 'delete'
          ? await fetch(url, { method: 'DELETE' })
          : await fetch(`${url}/${command.name}`, { method: 'POST' });

      if (command === 'delete' && response.status === 204) {
        router.replace(backHref);
        return;
      }

      if (response.status === 409) {
        setNotice(stale);
        router.refresh();
        return;
      }

      const outcome = await outcomeFromResponse(response, 200);

      if (outcome.kind === 'saved' && command !== 'delete') {
        setNotice(command.done);
        router.refresh();
      } else if (outcome.kind === 'signed_out') {
        router.replace('/sign-in');
      } else {
        setFailure(outcome.kind === 'failed' ? outcome.failure : 'unavailable');
      }
    } catch {
      setFailure('unavailable');
    } finally {
      setSending(false);
    }
  }

  return (
    <div>
      <div className="checkpoint-commands" role="group" aria-label="Actions">
        {commands.map((command) => (
          <Button
            key={command.name}
            type="button"
            onClick={() => send(command)}
          >
            {command.label}
          </Button>
        ))}
        {confirming ? (
          <>
            <Button ref={confirm} type="button" onClick={() => send('delete')}>
              Confirm delete
            </Button>
            <Button type="button" onClick={() => setConfirming(false)}>
              Keep the {noun}
            </Button>
          </>
        ) : (
          <Button type="button" onClick={() => setConfirming(true)}>
            Delete {noun}
          </Button>
        )}
      </div>
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failureText(failure)}
        </FormError>
      ) : null}
      {/* Always present, so a screen reader hears the text when it is put in. */}
      <p role="status" tabIndex={-1} ref={message}>
        {notice}
      </p>
    </div>
  );
}
