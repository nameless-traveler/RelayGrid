'use client';

import { Button, FormError, TextField } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import {
  failureText,
  outcomeFromResponse,
  type Failure,
} from './initiative-form';
import type { Command } from './readiness-shared';
import {
  checkEvidence,
  emptyEvidence,
  type EvidenceValues,
} from './record-form';

const stale =
  'This changed since the page was loaded. It now shows the latest.';

/**
 * The buttons that change a check's outcome or a decision's state, and the one
 * that deletes it, which asks a second time. A request has a body, and so a
 * `content-type`, only when a result is recorded with what was tested. The
 * message takes focus, since the button pressed may go away, and the page is
 * read again.
 */
export function RecordActions({
  url,
  noun,
  backHref,
  commands,
  recorded,
}: {
  /** The API's address of the record. */
  url: string;
  noun: string;
  /** Where to go once it is deleted. */
  backHref: string;
  commands: readonly Command[];
  /** What a check's latest result already holds, to spot a repeat. */
  recorded?: { testedVersion: string | null; testedNote: string | null };
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | undefined>();
  const [failure, setFailure] = useState<Failure | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [evidence, setEvidence] = useState(emptyEvidence);
  const [problems, setProblems] = useState<Partial<EvidenceValues>>({});
  const versionInput = useRef<HTMLInputElement>(null);
  const noteInput = useRef<HTMLInputElement>(null);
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

    setNotice(undefined);
    setFailure(undefined);
    setProblems({});
    let body: string | undefined;

    if (command !== 'delete' && command.records) {
      const checked = checkEvidence(evidence);

      if (checked.kind === 'problems') {
        setProblems(checked.problems);
        (checked.problems.testedVersion === undefined
          ? noteInput
          : versionInput
        ).current?.focus();
        return;
      }

      if (
        command.again &&
        checked.kind === 'send' &&
        evidence.testedVersion.trim() === (recorded?.testedVersion ?? '') &&
        evidence.testedNote.trim() === (recorded?.testedNote ?? '')
      ) {
        // The API would write nothing, so do not say it was recorded.
        setNotice('That is already what is recorded, so nothing changed.');
        return;
      }

      if (checked.kind === 'send') {
        body = JSON.stringify(checked.body);
      } else if (command.again) {
        setNotice('Enter a version or a note to record it again.');
        return;
      }
    }

    setSending(true);

    try {
      const response =
        command === 'delete'
          ? await fetch(url, { method: 'DELETE' })
          : await fetch(`${url}/${command.name}`, {
              method: 'POST',
              ...(body === undefined
                ? {}
                : { headers: { 'content-type': 'application/json' }, body }),
            });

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
        if (command.records) {
          setEvidence(emptyEvidence);
        }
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
      {commands.some((command) => command.records) ? (
        <>
          <TextField
            label="Tested version or commit"
            name="testedVersion"
            autoComplete="off"
            ref={versionInput}
            value={evidence.testedVersion}
            onChange={(event) =>
              setEvidence({ ...evidence, testedVersion: event.target.value })
            }
            error={problems.testedVersion}
          />
          <TextField
            label="What was tested, and the stage of development"
            name="testedNote"
            autoComplete="off"
            ref={noteInput}
            value={evidence.testedNote}
            onChange={(event) =>
              setEvidence({ ...evidence, testedNote: event.target.value })
            }
            error={problems.testedNote}
          />
        </>
      ) : null}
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
