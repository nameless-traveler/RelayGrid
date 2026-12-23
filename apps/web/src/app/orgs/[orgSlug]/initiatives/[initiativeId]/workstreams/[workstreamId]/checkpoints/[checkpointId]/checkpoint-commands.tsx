'use client';

import type { CheckpointCommand } from '@relaygrid/contracts';
import { Button, FormError } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import {
  commandLabel,
  commandsFor,
  type CheckpointStatus,
} from '../../../../../../../../../checkpoint-shared';
import {
  failureText,
  outcomeFromResponse,
  type Failure,
} from '../../../../../../../../../initiative-form';

const done: Record<CheckpointCommand, string> = {
  start: 'The checkpoint is started.',
  complete: 'The checkpoint is completed.',
  reopen: 'The checkpoint is reopened.',
  cancel: 'The checkpoint is cancelled.',
};

const stale =
  'The checkpoint changed since this page was loaded. It now shows the latest.';

/**
 * The buttons that change a checkpoint's status, for the status it has. Each
 * is a `POST` with no body and so no `content-type`. The outcome is a message
 * that takes focus, since the button that was pressed goes away, and the page
 * is read again to show the new status.
 */
export function CheckpointCommands({
  slug,
  checkpointId,
  status,
}: {
  slug: string;
  checkpointId: string;
  status: CheckpointStatus;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | undefined>();
  const [failure, setFailure] = useState<Failure | undefined>();
  const [sending, setSending] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) {
      alert.current?.focus();
    } else if (notice !== undefined) {
      message.current?.focus();
    }
  }, [failure, notice]);

  async function run(command: CheckpointCommand) {
    if (sending) {
      return;
    }

    setSending(true);
    setNotice(undefined);
    setFailure(undefined);

    try {
      const response = await fetch(
        `/v1/orgs/${encodeURIComponent(slug)}/checkpoints/${encodeURIComponent(checkpointId)}/${command}`,
        { method: 'POST' },
      );

      if (response.status === 409) {
        setNotice(stale);
        router.refresh();
        return;
      }

      const outcome = await outcomeFromResponse(response, 200);

      if (outcome.kind === 'saved') {
        setNotice(done[command]);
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
      <div className="checkpoint-commands" role="group" aria-label="Status">
        {commandsFor(status).map((command) => (
          <Button key={command} type="button" onClick={() => run(command)}>
            {commandLabel(command)}
          </Button>
        ))}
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
