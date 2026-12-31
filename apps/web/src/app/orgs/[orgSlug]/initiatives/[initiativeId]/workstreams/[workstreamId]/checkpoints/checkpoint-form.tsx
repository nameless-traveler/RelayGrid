'use client';

import { Button, FormError, TextField } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import {
  checkCheckpointChanges,
  checkNewCheckpoint,
  checkpointOutcome,
  emptyCheckpoint,
  type CheckpointProblems,
  type CheckpointValues,
} from '../../../../../../../../checkpoint-form';
import {
  failureText,
  type Failure,
} from '../../../../../../../../initiative-form';
import { workstreamHref } from '../../../../../../../../initiative-shared';
import type { OwnerChoice } from '../../../../../../../../owner-select';
import { useEditedRecord } from '../../../../../../../../edited-record';

/**
 * Creates a checkpoint of a workstream, or changes one (when `checkpoint` is
 * given), through the web origin (ADR 0009). A change sends only what differs.
 * Assignees are chosen from the organization's members, whom the page read for
 * an owner or operator, the only roles this form is shown to; an assignee who
 * has left stays listed until unticked. A new checkpoint takes the visitor
 * back to the workstream.
 */
export function CheckpointForm({
  slug,
  initiativeId,
  workstreamId,
  checkpoint,
  members,
}: {
  slug: string;
  initiativeId: string;
  workstreamId: string;
  checkpoint?: { id: string; initial: CheckpointValues } | undefined;
  members: readonly OwnerChoice[];
}) {
  const router = useRouter();
  const { saved, values, setSaved, setValues } = useEditedRecord(
    checkpoint?.initial ?? emptyCheckpoint,
  );
  const [problems, setProblems] = useState<CheckpointProblems>({});
  const [failure, setFailure] = useState<Failure | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const dueDateInput = useRef<HTMLInputElement>(null);
  const assignees = useRef<HTMLFieldSetElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) {
      alert.current?.focus();
    } else if (notice !== undefined) {
      status.current?.focus();
    }
  }, [failure, notice]);

  const choices = [
    ...members,
    ...saved.assigneeUserIds
      .filter((id) => !members.some((member) => member.userId === id))
      .map((userId) => ({ userId, label: 'Former member (not active)' })),
  ];

  function change(update: Partial<CheckpointValues>) {
    setValues((current) => ({ ...current, ...update }));
    setNotice(undefined);
    setProblems((current) => ({
      ...current,
      ...Object.fromEntries(Object.keys(update).map((key) => [key, undefined])),
    }));
  }

  function toggle(userId: string, checked: boolean) {
    change({
      assigneeUserIds: checked
        ? [...values.assigneeUserIds, userId]
        : values.assigneeUserIds.filter((id) => id !== userId),
    });
  }

  function showProblems(found: CheckpointProblems) {
    setProblems(found);

    if (found.title !== undefined) {
      titleInput.current?.focus();
    } else if (found.dueDate !== undefined) {
      dueDateInput.current?.focus();
    } else {
      assignees.current?.focus();
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) {
      return;
    }

    const checked =
      checkpoint === undefined
        ? checkNewCheckpoint(values)
        : checkCheckpointChanges(saved, values);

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
      const organization = `/v1/orgs/${encodeURIComponent(slug)}`;
      const response = await fetch(
        checkpoint === undefined
          ? `${organization}/initiatives/${encodeURIComponent(initiativeId)}/workstreams/${encodeURIComponent(workstreamId)}/checkpoints`
          : `${organization}/checkpoints/${encodeURIComponent(checkpoint.id)}`,
        {
          method: checkpoint === undefined ? 'POST' : 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(checked.body),
        },
      );
      const outcome = await checkpointOutcome(
        response,
        checkpoint === undefined ? 201 : 200,
      );

      if (outcome.kind === 'saved' && checked.kind === 'change') {
        setSaved(checked.next);
        setValues(checked.next);
        setNotice('Saved.');
        // The heading and the facts read what was saved.
        router.refresh();
      } else if (outcome.kind === 'saved') {
        router.replace(workstreamHref(slug, initiativeId, workstreamId));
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
      {checkpoint === undefined ? null : (
        <h2 className="rg-visually-hidden">Edit checkpoint</h2>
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
      <TextField
        label="Due date"
        name="dueDate"
        type="date"
        ref={dueDateInput}
        value={values.dueDate}
        onChange={(event) => change({ dueDate: event.target.value })}
        error={problems.dueDate}
      />
      <fieldset
        className="assignees"
        ref={assignees}
        tabIndex={-1}
        aria-describedby={
          problems.assigneeUserIds === undefined ? undefined : 'assignees-error'
        }
      >
        <legend>Assignees</legend>
        {choices.map((member) => (
          <label key={member.userId}>
            <input
              type="checkbox"
              checked={values.assigneeUserIds.includes(member.userId)}
              onChange={(event) => toggle(member.userId, event.target.checked)}
            />
            {member.label}
          </label>
        ))}
        {problems.assigneeUserIds === undefined ? null : (
          <p className="rg-form-error" id="assignees-error" role="alert">
            {problems.assigneeUserIds}
          </p>
        )}
      </fieldset>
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
          : checkpoint === undefined
            ? 'Create checkpoint'
            : 'Save changes'}
      </Button>
    </form>
  );
}
