'use client';

import {
  Button,
  FormError,
  Link,
  SelectField,
  TextField,
} from '@relaygrid/design-system';
import {
  earliestInitiativeDate,
  latestInitiativeDate,
} from '@relaygrid/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { listHref, statusOptions } from '../../../../../initiative-shared';

import {
  failureText,
  outcomeFromResponse,
  type Failure,
  type FieldProblems,
} from '../../../../../initiative-form';

import { checkInitiative } from './create-initiative';

/**
 * Creates an initiative through the web origin (ADR 0009). Field problems sit
 * next to their input and focus goes to the first one; any other failure is a
 * message that takes focus. When it works, the visitor is sent to the list,
 * where the new initiative is, and a link stays as a fallback. The dates are
 * optional; the owner is chosen on the edit screen, where the members are.
 */
export function CreateInitiativeForm({ slug }: { slug: string }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [status, setStatus] = useState('planned');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [problems, setProblems] = useState<FieldProblems>({});
  const [failure, setFailure] = useState<Failure | undefined>();
  const [sending, setSending] = useState(false);
  const [created, setCreated] = useState<string | undefined>();
  const nameInput = useRef<HTMLInputElement>(null);
  const startInput = useRef<HTMLInputElement>(null);
  const dueInput = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);

  // The form is replaced by the confirmation, so focus would be lost; a
  // failure message is announced and focused like the sign-in form's.
  useEffect(() => {
    if (created !== undefined) {
      confirmation.current?.focus();
    } else if (failure !== undefined) {
      alert.current?.focus();
    }
  }, [created, failure]);

  function focusFirst(found: FieldProblems) {
    (found.name !== undefined
      ? nameInput
      : found.startDate !== undefined
        ? startInput
        : dueInput
    ).current?.focus();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) {
      return;
    }

    const checked = checkInitiative({ name, status, startDate, dueDate });

    if ('problems' in checked) {
      setProblems(checked.problems);
      focusFirst(checked.problems);
      return;
    }

    setSending(true);
    setProblems({});
    setFailure(undefined);

    try {
      const response = await fetch(
        `/v1/orgs/${encodeURIComponent(slug)}/initiatives`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(checked.value),
        },
      );
      const outcome = await outcomeFromResponse(response, 201);

      if (outcome.kind === 'saved') {
        setCreated(checked.value.name);
        router.replace(listHref(slug));
      } else if (outcome.kind === 'signed_out') {
        router.replace('/sign-in');
      } else if (outcome.kind === 'fields') {
        setProblems(outcome.problems);
        focusFirst(outcome.problems);
      } else {
        setFailure(outcome.failure);
      }
    } catch {
      setFailure('unavailable');
    } finally {
      setSending(false);
    }
  }

  if (created !== undefined) {
    return (
      <div role="status" tabIndex={-1} ref={confirmation}>
        <p>
          Created <strong>{created}</strong>. Opening the list…
        </p>
        <Link href={listHref(slug)}>Open the list of initiatives</Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <TextField
        label="Name"
        name="name"
        autoComplete="off"
        required
        ref={nameInput}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          setProblems((current) => ({ ...current, name: undefined }));
        }}
        error={problems.name}
      />
      <SelectField
        label="Status"
        name="status"
        value={status}
        onChange={(event) => setStatus(event.target.value)}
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
        value={startDate}
        onChange={(event) => {
          setStartDate(event.target.value);
          setProblems((current) => ({
            ...current,
            startDate: undefined,
            dueDate: undefined,
          }));
        }}
        error={problems.startDate}
      />
      <TextField
        label="Due date (optional)"
        name="dueDate"
        type="date"
        min={earliestInitiativeDate}
        max={latestInitiativeDate}
        ref={dueInput}
        value={dueDate}
        onChange={(event) => {
          setDueDate(event.target.value);
          setProblems((current) => ({ ...current, dueDate: undefined }));
        }}
        error={problems.dueDate}
      />
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failureText(failure)}
        </FormError>
      ) : null}
      <Button type="submit">
        {sending ? 'Creating…' : 'Create initiative'}
      </Button>
    </form>
  );
}
