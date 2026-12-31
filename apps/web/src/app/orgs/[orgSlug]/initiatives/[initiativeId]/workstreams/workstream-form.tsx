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
  const { saved, values, setSaved, setValues } = useEditedRecord(
    workstream?.initial ?? emptyWorkstream,
  );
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

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) {
      return;
    }

    const checked =
      workstream === undefined
        ? checkNewWorkstream(values)
        : checkWorkstreamChanges(saved, values);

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
      const response = await fetch(
        workstream === undefined
          ? list
          : `${list}/${encodeURIComponent(workstream.id)}`,
        {
          method: workstream === undefined ? 'POST' : 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(checked.body),
        },
      );
      const outcome = await outcomeFromResponse(
        response,
        workstream === undefined ? 201 : 200,
        'workstream',
      );

      if (outcome.kind === 'saved' && checked.kind === 'change') {
        setSaved(checked.next);
        setValues(checked.next);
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
