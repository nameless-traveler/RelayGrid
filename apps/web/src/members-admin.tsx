'use client';

import {
  createInvitationBodySchema,
  type InvitationPageResponse,
  type InvitationRole,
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
  emailProblem,
  inviteFailed,
  inviteOutcome,
  roleNames,
} from './invitation-shared';
import { reviewTimeText } from './readiness-shared';

const api = (slug: string) =>
  `/v1/orgs/${encodeURIComponent(slug)}/invitations`;

/** Sends an invitation; the message or the problem takes focus. */
export function InviteForm({
  slug,
  roles,
}: {
  slug: string;
  /** The roles the visitor may invite, as the API said. */
  roles: readonly InvitationRole[];
}) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InvitationRole>(
    roles.includes('contributor') ? 'contributor' : roles[0]!,
  );
  const [emailError, setEmailError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) alert.current?.focus();
    else if (notice !== undefined) message.current?.focus();
  }, [failure, notice]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) return;

    setEmailError(undefined);
    setFailure(undefined);
    setNotice(undefined);
    const body = createInvitationBodySchema.safeParse({
      email: email.trim(),
      role,
    });

    if (!body.success) {
      setEmailError(emailProblem);
      input.current?.focus();
      return;
    }

    setSending(true);

    try {
      const response = await fetch(api(slug), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body.data),
      });
      const outcome = await inviteOutcome(response);

      if (outcome.kind === 'sent') {
        setNotice(`Invitation sent to ${body.data.email}.`);
        setEmail('');
        router.refresh();
      } else if (outcome.kind === 'signed_out') {
        router.replace('/sign-in');
      } else if (outcome.kind === 'email') {
        setEmailError(outcome.problem);
        input.current?.focus();
      } else {
        setFailure(outcome.problem);
      }
    } catch {
      setFailure(inviteFailed);
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="off"
        required
        ref={input}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={emailError}
      />
      <SelectField
        label="Role"
        name="role"
        value={role}
        onChange={(event) => setRole(event.target.value as InvitationRole)}
      >
        {roles.map((each) => (
          <option key={each} value={each}>
            {roleNames[each]}
          </option>
        ))}
      </SelectField>
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failure}
        </FormError>
      ) : null}
      <Button type="submit">{sending ? 'Sending…' : 'Send invitation'}</Button>
      {/* Always present, so a screen reader hears the text when it is put in. */}
      <p role="status" tabIndex={-1} ref={message}>
        {notice}
      </p>
    </form>
  );
}

/** The invitations that wait, each with what withdraws it. */
export function WaitingInvitations({
  slug,
  items,
}: {
  slug: string;
  items: InvitationPageResponse['items'];
}) {
  const router = useRouter();
  const [failure, setFailure] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) alert.current?.focus();
    else if (notice !== undefined) message.current?.focus();
  }, [failure, notice]);

  async function withdraw(id: string, email: string) {
    if (sending) return;

    setSending(true);
    setFailure(undefined);
    setNotice(undefined);

    try {
      const response = await fetch(`${api(slug)}/${id}`, { method: 'DELETE' });

      if (response.status === 204 || response.status === 404) {
        setNotice(`The invitation to ${email} no longer works.`);
        router.refresh();
      } else if (response.status === 401) {
        router.replace('/sign-in');
      } else {
        setFailure(
          response.status === 403
            ? 'Your role does not allow that.'
            : 'We could not withdraw the invitation. Try again.',
        );
      }
    } catch {
      setFailure('We could not withdraw the invitation. Try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      {items.length === 0 ? (
        <p>No invitation is waiting.</p>
      ) : (
        <ul className="initiative-list" aria-label="Waiting invitations">
          {items.map((item) => (
            <li key={item.id}>
              <p className="initiative-name">{item.email}</p>
              <p>
                {roleNames[item.role]}, expires{' '}
                <time dateTime={item.expiresAt}>
                  {reviewTimeText(item.expiresAt)}
                </time>
              </p>
              {item.canWithdraw ? (
                <Button
                  type="button"
                  aria-label={`Withdraw the invitation to ${item.email}`}
                  onClick={() => withdraw(item.id, item.email)}
                >
                  Withdraw
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failure}
        </FormError>
      ) : null}
      <p role="status" tabIndex={-1} ref={message}>
        {notice}
      </p>
    </>
  );
}
