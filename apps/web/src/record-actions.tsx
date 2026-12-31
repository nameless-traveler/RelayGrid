'use client';

import { Button, FormError, TextField } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { ChangedElsewhere } from './changed-elsewhere';
import { clashingFields, recordIn } from './concurrent-edit';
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
 * `content-type`, only when it records a result. The
 * message takes focus, since the button pressed may go away, and the page is
 * read again.
 */
export function RecordActions({
  url,
  noun,
  backHref,
  commands,
  updatedAt,
  canDelete = true,
}: {
  /** The API's address of the record. */
  url: string;
  noun: string;
  /** Where to go once it is deleted. */
  backHref: string;
  commands: readonly Command[];
  /** When the record last changed, as the page was first shown. */
  updatedAt: string;
  /** Off for a contributor, who may only record a result. */
  canDelete?: boolean;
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
  /** The delete button takes focus back after "Keep the …", which goes away. */
  const kept = useRef(false);
  /** A change made by someone else after this refuses the delete. */
  const [seen, setSeen] = useState(updatedAt);
  /** Set when a delete was refused for that, each time anew. */
  const [changed, setChanged] = useState<{ since: string }>();

  function keep() {
    kept.current = true;
    setChanged(undefined);
    setConfirming(false);
  }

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
    setChanged(undefined);

    if (command !== 'delete') {
      setConfirming(false);
    }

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

      body = JSON.stringify(checked.body);
    }

    setSending(true);

    try {
      const response =
        command === 'delete'
          ? await fetch(`${url}?unchangedSince=${encodeURIComponent(seen)}`, {
              method: 'DELETE',
            })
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

      if (
        command === 'delete' &&
        (await clashingFields(response)) !== undefined
      ) {
        const latest = await fetch(url);
        const record = latest.ok
          ? await recordIn(
              latest,
              noun === 'check' ? 'readinessCheck' : 'decision',
            )
          : undefined;
        const since = record?.['updatedAt'];

        if (typeof since === 'string') {
          // They are told now, so only a further change refuses again.
          setSeen(since);
          setChanged({ since });
        } else {
          setFailure('unavailable');
        }

        router.refresh();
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
        {!canDelete || changed !== undefined ? null : confirming ? (
          <>
            <Button ref={confirm} type="button" onClick={() => send('delete')}>
              Confirm delete
            </Button>
            <Button type="button" onClick={keep}>
              Keep the {noun}
            </Button>
          </>
        ) : (
          <Button
            ref={(button) => {
              if (button && kept.current) {
                kept.current = false;
                button.focus();
              }
            }}
            type="button"
            onClick={() => setConfirming(true)}
          >
            Delete {noun}
          </Button>
        )}
      </div>
      {changed === undefined ? null : (
        <ChangedElsewhere
          about={changed}
          summary={`Someone else changed this ${noun} since you opened it, so it was not deleted. The page now shows the latest.`}
        >
          <Button type="button" onClick={() => send('delete')}>
            Delete anyway
          </Button>
          <Button type="button" onClick={keep}>
            Keep the {noun}
          </Button>
        </ChangedElsewhere>
      )}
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
