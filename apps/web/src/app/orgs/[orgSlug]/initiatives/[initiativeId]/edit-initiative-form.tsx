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

import { checkChanges, type InitiativeValues } from './edit-initiative';

export interface OwnerChoice {
  userId: string;
  label: string;
}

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
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState(initial);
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

  // An owner who is no longer a member is still the owner until it is changed,
  // so the form shows them rather than silently choosing "No owner".
  const choices =
    saved.ownerUserId === '' ||
    members.some((member) => member.userId === saved.ownerUserId)
      ? members
      : [
          ...members,
          { userId: saved.ownerUserId, label: 'Former member (not active)' },
        ];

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

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) {
      return;
    }

    const checked = checkChanges(saved, values);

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
      const response = await fetch(
        `/v1/orgs/${encodeURIComponent(slug)}/initiatives/${encodeURIComponent(initiativeId)}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(checked.body),
        },
      );
      const outcome = await outcomeFromResponse(response, 200);

      if (outcome.kind === 'saved') {
        setSaved(checked.next);
        setValues(checked.next);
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
      <SelectField
        label="Owner"
        name="ownerUserId"
        ref={ownerInput}
        value={values.ownerUserId}
        onChange={(event) => change('ownerUserId', event.target.value)}
        error={problems.ownerUserId}
      >
        <option value="">No owner</option>
        {choices.map((member) => (
          <option key={member.userId} value={member.userId}>
            {member.label}
          </option>
        ))}
      </SelectField>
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
