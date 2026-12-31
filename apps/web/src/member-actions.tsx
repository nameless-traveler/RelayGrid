'use client';

import type {
  InvitationRole,
  MemberDetailsResponse,
} from '@relaygrid/contracts';
import { Button, FormError, SelectField } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { roleNames } from './invitation-shared';
import {
  memberProblem,
  notSaved,
  removalText,
  roleHint,
} from './member-shared';

const api = (slug: string, userId: string) =>
  `/v1/orgs/${encodeURIComponent(slug)}/members/${encodeURIComponent(userId)}`;

/** Gives a member another role; the message or the problem takes focus. */
export function RoleForm({
  slug,
  userId,
  current,
  roles,
  self,
  invitations,
}: {
  slug: string;
  userId: string;
  /** The role they have. */
  current: InvitationRole;
  /** The roles the visitor may give them, as the API said. */
  roles: readonly InvitationRole[];
  self: boolean;
  /** The waiting invitations they sent. */
  invitations: number;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState(current);
  const [notice, setNotice] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) alert.current?.focus();
    else if (notice !== undefined) message.current?.focus();
  }, [failure, notice]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) return;

    setFailure(undefined);

    if (chosen === current) {
      setNotice('Nothing to change.');
      return;
    }

    setNotice(undefined);
    setSending(true);

    try {
      const response = await fetch(api(slug, userId), {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: chosen }),
      });

      if (response.status === 200) {
        setNotice(
          `${self ? 'Your' : 'Their'} role is now ${roleNames[chosen]}.`,
        );
        router.refresh();
      } else if (response.status === 401) {
        router.replace('/sign-in');
      } else {
        setFailure(await memberProblem(response));
      }
    } catch {
      setFailure(notSaved);
    } finally {
      setSending(false);
    }
  }

  const hint = roleHint(current, chosen, invitations, self);

  return (
    <form onSubmit={onSubmit} noValidate>
      <SelectField
        label="New role"
        name="role"
        value={chosen}
        aria-describedby={hint === undefined ? undefined : 'role-hint'}
        onChange={(event) => {
          setChosen(event.target.value as InvitationRole);
          setNotice(undefined);
        }}
      >
        {roles.map((each) => (
          <option key={each} value={each}>
            {roleNames[each]}
          </option>
        ))}
      </SelectField>
      {hint === undefined ? null : <p id="role-hint">{hint}</p>}
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failure}
        </FormError>
      ) : null}
      <Button type="submit">{sending ? 'Saving…' : 'Save role'}</Button>
      {/* Always present, so a screen reader hears the text when it is put in. */}
      <p role="status" tabIndex={-1} ref={message}>
        {notice}
      </p>
    </form>
  );
}

/**
 * Removes a member, or lets the visitor leave, after a second press. What it
 * does is said first.
 */
export function RemoveMember({
  slug,
  userId,
  self,
  work,
}: {
  slug: string;
  userId: string;
  self: boolean;
  work: MemberDetailsResponse['unfinishedWork'];
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  /** The first button takes focus back after the second thoughts one. */
  const kept = useRef(false);

  useEffect(() => {
    if (failure !== undefined) alert.current?.focus();
  }, [failure]);

  useEffect(() => {
    if (confirming) confirm.current?.focus();
  }, [confirming]);

  async function remove() {
    if (sending) return;

    setSending(true);
    setFailure(undefined);

    try {
      const response = await fetch(api(slug, userId), { method: 'DELETE' });

      if (response.status === 204) {
        router.replace(
          self ? '/orgs' : `/orgs/${encodeURIComponent(slug)}/members`,
        );
        router.refresh();
        return;
      }

      if (response.status === 401) {
        router.replace('/sign-in');
        return;
      }

      setFailure(await memberProblem(response));
      setConfirming(false);
    } catch {
      setFailure(notSaved);
    }

    setSending(false);
  }

  return (
    <>
      <p>{removalText(work, self)}</p>
      <div className="checkpoint-commands" role="group" aria-label="Actions">
        {confirming ? (
          <>
            <Button ref={confirm} type="button" onClick={remove}>
              {self ? 'Confirm leaving' : 'Confirm removal'}
            </Button>
            <Button
              type="button"
              onClick={() => {
                kept.current = true;
                setConfirming(false);
              }}
            >
              {self ? 'Stay' : 'Keep them'}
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
            {self ? 'Leave organization' : 'Remove from organization'}
          </Button>
        )}
      </div>
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failure}
        </FormError>
      ) : null}
    </>
  );
}
