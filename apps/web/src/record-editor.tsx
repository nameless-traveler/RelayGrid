'use client';

import { Button, FormError, TextField } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { failureText, type Failure } from './initiative-form';
import { OwnerSelect, type OwnerChoice } from './owner-select';
import {
  checkRecord,
  emptyRecord,
  recordOutcome,
  type RecordProblems,
  type RecordType,
  type RecordValues,
} from './record-form';
import { SaveClash } from './changed-elsewhere';
import {
  dateWords,
  formValues,
  ownerWords,
  readConflict,
  recordIn,
  theirLines,
  useConflict,
  usedTheirs,
  withExpected,
} from './concurrent-edit';
import { useEditedRecord } from './edited-record';

/**
 * Creates a readiness check or a decision, or changes one (when `initial` is
 * given), through the web origin (ADR 0009). Shown to owners and operators
 * only. A new record takes the visitor to `backHref`.
 */
export function RecordForm({
  type,
  url,
  backHref,
  initial,
  members,
}: {
  type: RecordType;
  /** The API's address: the collection to create in, or the record. */
  url: string;
  backHref: string;
  initial?: RecordValues | undefined;
  members: readonly OwnerChoice[];
}) {
  const router = useRouter();
  const edited = useEditedRecord(initial ?? emptyRecord);
  const { values, setSaved, setValues } = edited;
  const saved = initial === undefined ? undefined : edited.saved;
  const { conflict, setConflict, keepMine, takeTheirs } = useConflict(edited);
  const [problems, setProblems] = useState<RecordProblems>({});
  const [failure, setFailure] = useState<Failure | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const ownerInput = useRef<HTMLSelectElement>(null);
  const dueDateInput = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) {
      alert.current?.focus();
    } else if (notice !== undefined) {
      status.current?.focus();
    }
  }, [failure, notice]);

  function change(update: Partial<RecordValues>) {
    setValues((current) => ({ ...current, ...update }));
    setNotice(undefined);
    setProblems((current) => ({
      ...current,
      ...Object.fromEntries(Object.keys(update).map((key) => [key, undefined])),
    }));
  }

  function showProblems(found: RecordProblems) {
    setProblems(found);

    if (found.title !== undefined) {
      titleInput.current?.focus();
    } else if (found.ownerUserId !== undefined) {
      ownerInput.current?.focus();
    } else {
      dueDateInput.current?.focus();
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(saved);
  }

  /** Saves what differs from `baseline`, the values the changes were made from. */
  async function save(baseline: RecordValues | undefined) {
    if (sending) {
      return;
    }

    setConflict(undefined);
    const checked = checkRecord(type, baseline, values);
    setFailure(undefined);
    setNotice(undefined);
    setProblems({});

    if (checked.kind === 'nothing') {
      setNotice('There is nothing to change.');
      return;
    }

    if (checked.kind === 'problems') {
      showProblems(checked.problems);
      return;
    }

    setSending(true);

    try {
      const response = await fetch(url, {
        method: baseline === undefined ? 'POST' : 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          baseline === undefined
            ? checked.body
            : withExpected(checked.body, baseline),
        ),
      });
      const key = type === 'check' ? 'readinessCheck' : 'decision';
      const clash = await readConflict(response, url, key, values);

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

      const outcome = await recordOutcome(
        response,
        saved === undefined ? 201 : 200,
      );

      if (outcome.kind === 'saved' && saved !== undefined) {
        // What is stored, which may hold someone else's other changes too.
        const record = await recordIn(response, key);
        const next = record
          ? formValues(values, record)
          : { ...values, title: values.title.trim() };
        setSaved(next);
        setValues(next);
        setNotice('Saved.');
        router.refresh();
      } else if (outcome.kind === 'saved') {
        router.replace(backHref);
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
      {initial === undefined ? null : (
        <h2 className="rg-visually-hidden">Edit {type}</h2>
      )}
      <TextField
        label="Title"
        name="title"
        autoComplete="off"
        required
        ref={titleInput}
        value={values.title}
        onChange={(event) => change({ title: event.target.value })}
        error={problems.title}
      />
      <OwnerSelect
        value={values.ownerUserId}
        stored={saved?.ownerUserId ?? ''}
        members={members}
        error={problems.ownerUserId}
        selectRef={ownerInput}
        onChange={(ownerUserId) => change({ ownerUserId })}
      />
      {type === 'decision' ? (
        <TextField
          label="Due date"
          name="dueDate"
          type="date"
          ref={dueDateInput}
          value={values.dueDate}
          onChange={(event) => change({ dueDate: event.target.value })}
          error={problems.dueDate}
        />
      ) : null}
      {conflict === undefined ? null : (
        <SaveClash
          about={conflict}
          lines={theirLines(conflict, {
            title: { label: 'Title' },
            ownerUserId: { label: 'Owner', text: ownerWords(members) },
            dueDate: { label: 'Due date', text: dateWords },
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
          : saved === undefined
            ? `Create ${type}`
            : 'Save changes'}
      </Button>
    </form>
  );
}
