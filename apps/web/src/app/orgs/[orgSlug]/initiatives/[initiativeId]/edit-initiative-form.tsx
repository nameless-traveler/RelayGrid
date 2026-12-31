'use client';

import {
  earliestInitiativeDate,
  latestInitiativeDate,
} from '@relaygrid/contracts';
import {
  Button,
  FormError,
  SelectField,
  TextField,
} from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import {
  failureText,
  firstProblem,
  outcomeFromResponse,
  type Failure,
  type FieldProblems,
} from '../../../../../initiative-form';
import { statusOptions } from '../../../../../initiative-shared';
import { OwnerSelect, type OwnerChoice } from '../../../../../owner-select';

import { checkChanges, type InitiativeValues } from './edit-initiative';
import { SaveClash } from '../../../../../changed-elsewhere';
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
} from '../../../../../concurrent-edit';
import { useEditedRecord } from '../../../../../edited-record';

/**
 * Changes an initiative through the web origin (ADR 0009). Only what differs
 * is sent. The owner is chosen from the organization's members, whom the page
 * read for an owner or operator, the only roles this form is shown to. Field
 * problems sit next to their input and focus goes to the first; the result of
 * a save, or any other failure, is a message that takes focus.
 */
export function EditInitiativeForm({
  slug,
  initiativeId,
  initial,
  members,
}: {
  slug: string;
  initiativeId: string;
  initial: InitiativeValues;
  members: readonly OwnerChoice[];
}) {
  const router = useRouter();
  const edited = useEditedRecord(initial);
  const { saved, values, setSaved, setValues } = edited;
  const { conflict, setConflict, keepMine, takeTheirs } = useConflict(edited);
  const [problems, setProblems] = useState<FieldProblems>({});
  const [failure, setFailure] = useState<Failure | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const startInput = useRef<HTMLInputElement>(null);
  const dueInput = useRef<HTMLInputElement>(null);
  const ownerInput = useRef<HTMLSelectElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) {
      alert.current?.focus();
    } else if (notice !== undefined) {
      status.current?.focus();
    }
  }, [notice, failure]);

  function change(field: keyof InitiativeValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setNotice(undefined);
    setProblems((current) => ({
      ...current,
      [field]: undefined,
      // The two dates depend on each other.
      ...(field === 'startDate' || field === 'dueDate'
        ? { dueDate: undefined }
        : {}),
    }));
  }

  function showProblems(found: FieldProblems) {
    setProblems(found);

    // The problems given always name at least one input; the owner is the last.
    const first = firstProblem(found);
    const target =
      first === 'name'
        ? nameInput
        : first === 'startDate'
          ? startInput
          : first === 'dueDate'
            ? dueInput
            : ownerInput;

    target.current?.focus();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(saved);
  }

  /** Saves what differs from `baseline`, the values the changes were made from. */
  async function save(baseline: InitiativeValues) {
    if (sending) {
      return;
    }

    setConflict(undefined);
    const checked = checkChanges(baseline, values);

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
      const url = `/v1/orgs/${encodeURIComponent(slug)}/initiatives/${encodeURIComponent(initiativeId)}`;
      const response = await fetch(url, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(withExpected(checked.body, baseline)),
      });
      const clash = await readConflict(response, url, 'initiative', values);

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

      const outcome = await outcomeFromResponse(response, 200);

      if (outcome.kind === 'saved') {
        // What is stored, which may hold someone else's other changes too.
        const record = await recordIn(response, 'initiative');
        const next = record ? formValues(values, record) : checked.next;
        setSaved(next);
        setValues(next);
        setNotice('Saved.');
        // The heading and the list read what was saved.
        router.refresh();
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
      <h2 className="rg-visually-hidden">Edit initiative</h2>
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
      <SelectField
        label="Status"
        name="status"
        value={values.status}
        onChange={(event) => change('status', event.target.value)}
      >
        {statusOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Start date (optional)"
        name="startDate"
        type="date"
        min={earliestInitiativeDate}
        max={latestInitiativeDate}
        ref={startInput}
        value={values.startDate}
        onChange={(event) => change('startDate', event.target.value)}
        error={problems.startDate}
      />
      <TextField
        label="Due date (optional)"
        name="dueDate"
        type="date"
        min={earliestInitiativeDate}
        max={latestInitiativeDate}
        ref={dueInput}
        value={values.dueDate}
        onChange={(event) => change('dueDate', event.target.value)}
        error={problems.dueDate}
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
            status: {
              label: 'Status',
              text: (status) =>
                statusOptions.find((option) => option.value === status)
                  ?.label ?? status,
            },
            startDate: { label: 'Start date', text: dateWords },
            dueDate: { label: 'Due date', text: dateWords },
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
      <Button type="submit">{sending ? 'Saving…' : 'Save changes'}</Button>
    </form>
  );
}
