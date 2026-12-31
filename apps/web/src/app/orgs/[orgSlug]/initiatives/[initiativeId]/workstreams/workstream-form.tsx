'use client';

import { Button, FormError, TextField } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import {
  failureText,
  firstProblem,
  outcomeFromResponse,
  type Failure,
  type FieldProblems,
} from '../../../../../../initiative-form';
import { detailHref } from '../../../../../../initiative-shared';
import { OwnerSelect, type OwnerChoice } from '../../../../../../owner-select';
import {
  checkNewWorkstream,
  checkWorkstreamChanges,
  emptyWorkstream,
  type WorkstreamValues,
} from '../../../../../../workstream-form';
import { SaveClash } from '../../../../../../changed-elsewhere';
import {
  formValues,
  ownerWords,
  readConflict,
  recordIn,
  theirLines,
  useConflict,
  usedTheirs,
  withExpected,
} from '../../../../../../concurrent-edit';
import { useEditedRecord } from '../../../../../../edited-record';

/**
 * Creates a workstream of an initiative, or changes one (when `workstream` is
 * given), through the web origin (ADR 0009). A change sends only what differs.
 * The owner is chosen from the organization's members, whom the page read for
 * an owner or operator, the only roles this form is shown to. Field problems
 * sit next to their input and focus goes to the first; the result of a save,
 * or any other failure, is a message that takes focus. A new workstream takes
 * the visitor back to the initiative.
 */
export function WorkstreamForm({
  slug,
  initiativeId,
  workstream,
  members,
}: {
  slug: string;
  initiativeId: string;
  workstream?: { id: string; initial: WorkstreamValues } | undefined;
  members: readonly OwnerChoice[];
}) {
  const router = useRouter();
  const edited = useEditedRecord(workstream?.initial ?? emptyWorkstream);
  const { saved, values, setSaved, setValues } = edited;
  const { conflict, setConflict, keepMine, takeTheirs } = useConflict(edited);
  const [problems, setProblems] = useState<FieldProblems>({});
  const [failure, setFailure] = useState<Failure | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const ownerInput = useRef<HTMLSelectElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) {
      alert.current?.focus();
    } else if (notice !== undefined) {
      status.current?.focus();
    }
  }, [failure, notice]);

  function change(field: keyof WorkstreamValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setNotice(undefined);
    setProblems((current) => ({ ...current, [field]: undefined }));
  }

  function showProblems(found: FieldProblems) {
    setProblems(found);

    // The problems given always name an input; the owner is the last.
    (firstProblem(found) === 'name' ? nameInput : ownerInput).current?.focus();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(saved);
  }

  /** Saves what differs from `baseline`, the values the changes were made from. */
  async function save(baseline: typeof saved) {
    if (sending) {
      return;
    }

    setConflict(undefined);
    const checked =
      workstream === undefined
        ? checkNewWorkstream(values)
        : checkWorkstreamChanges(baseline, values);

    if (checked.kind === 'nothing') {
      setFailure(undefined);
      setProblems({});
      setNotice('There is nothing to change.');
      return;
    }

    if (checked.kind === 'problems') {
      setNotice(undefined);
      showProblems(checked.problems);
      return;
    }

    setSending(true);
    setProblems({});
    setFailure(undefined);
    setNotice(undefined);

    try {
      const list = `/v1/orgs/${encodeURIComponent(slug)}/initiatives/${encodeURIComponent(initiativeId)}/workstreams`;
      const url =
        workstream === undefined
          ? list
          : `${list}/${encodeURIComponent(workstream.id)}`;
      const response = await fetch(url, {
        method: workstream === undefined ? 'POST' : 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          workstream === undefined
            ? checked.body
            : withExpected(checked.body, baseline),
        ),
      });
      const clash = await readConflict(response, url, 'workstream', values);

      if (clash === 'unreadable') {
        setFailure('unavailable');
        return;
      }

      if (clash !== undefined) {
        setConflict(clash);
        // The fields the member has not touched show the latest.
        router.refresh();
        return;
      }

      const outcome = await outcomeFromResponse(
        response,
        workstream === undefined ? 201 : 200,
        'workstream',
      );

      if (outcome.kind === 'saved' && checked.kind === 'change') {
        // What is stored, which may hold someone else's other changes too.
        const record = await recordIn(response, 'workstream');
        const next = record ? formValues(values, record) : checked.next;
        setSaved(next);
        setValues(next);
        setNotice('Saved.');
        // The heading reads what was saved.
        router.refresh();
      } else if (outcome.kind === 'saved') {
        router.replace(detailHref(slug, initiativeId));
      } else if (outcome.kind === 'signed_out') {
        router.replace('/sign-in');
      } else if (outcome.kind === 'fields') {
        showProblems(outcome.problems);
      } else {
        setFailure(outcome.failure);
      }
    } catch {
      setFailure('unavailable');
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      {/* For a screen reader, which moves by heading; the fields show what this is. */}
      {workstream === undefined ? null : (
        <h2 className="rg-visually-hidden">Edit workstream</h2>
      )}
      <TextField
        label="Name"
        name="name"
        autoComplete="off"
        required
        ref={nameInput}
        value={values.name}
        onChange={(event) => change('name', event.target.value)}
        error={problems.name}
      />
      <OwnerSelect
        value={values.ownerUserId}
        stored={saved.ownerUserId}
        members={members}
        error={problems.ownerUserId}
        selectRef={ownerInput}
        onChange={(value) => change('ownerUserId', value)}
      />
      {conflict === undefined ? null : (
        <SaveClash
          about={conflict}
          lines={theirLines(conflict, {
            name: { label: 'Name' },
            ownerUserId: { label: 'Owner', text: ownerWords(members) },
          })}
          onKeepMine={() => void save(keepMine())}
          onUseTheirs={() => {
            takeTheirs();
            setNotice(usedTheirs);
          }}
        />
      )}
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failureText(failure)}
        </FormError>
      ) : null}
      {/* Always present, so a screen reader hears the text when it is put in. */}
      <p role="status" tabIndex={-1} ref={status}>
        {notice}
      </p>
      <Button type="submit">
        {sending
          ? 'Saving…'
          : workstream === undefined
            ? 'Create workstream'
            : 'Save changes'}
      </Button>
    </form>
  );
}
