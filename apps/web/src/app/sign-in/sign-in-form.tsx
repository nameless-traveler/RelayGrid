'use client';

import { Button, FormError, TextField } from '@relaygrid/design-system';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';

import { problemFromStatus, problemText, type SignInProblem } from './messages';

const emailSchema = z.email();

/**
 * Asks the API to email a sign-in link. The browser only talks to the web
 * origin, which forwards `/api/auth/*` (ADR 0009). After the link works the
 * visitor lands on `callbackURL`; a link that does not work lands on sign-in with
 * `?error=`, which the page turns into `linkProblem`.
 */
export function SignInForm({
  linkProblem,
  signedOut = false,
  callbackURL = '/orgs',
}: {
  linkProblem?: SignInProblem | undefined;
  signedOut?: boolean | undefined;
  /** Where the emailed link lands: a path of this app. */
  callbackURL?: string | undefined;
}) {
  const [sentTo, setSentTo] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<SignInProblem | undefined>(
    linkProblem,
  );
  const input = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const returning = useRef(false);
  const [signedOutNote, setSignedOutNote] = useState(signedOut);
  const note = useRef<HTMLParagraphElement>(null);
  const arrivedFromSignOut = useRef(signedOut);

  // Focus goes where the visitor needs to look next: the confirmation after
  // the link was sent, the field when the address is wrong or they came back
  // to change it, otherwise the message (including the one a bad link brought
  // them here with). On arrival from sign-out, which removed the button that
  // had focus, it is the note, unless a message has a better claim.
  useEffect(() => {
    if (sentTo !== undefined) {
      status.current?.focus();
    } else if (problem === 'invalid_email' || returning.current) {
      returning.current = false;
      input.current?.focus();
    } else if (problem !== undefined) {
      alert.current?.focus();
    } else if (arrivedFromSignOut.current) {
      note.current?.focus();
    }

    arrivedFromSignOut.current = false;
  }, [sentTo, problem]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) {
      return;
    }

    const email = new FormData(event.currentTarget).get('email');
    // An email input already drops spaces around the address.
    const parsed = emailSchema.safeParse(
      typeof email === 'string' ? email : '',
    );

    if (!parsed.success) {
      setProblem('invalid_email');
      input.current?.focus();
      return;
    }

    setSending(true);
    setProblem(undefined);
    setSignedOutNote(false);

    try {
      const response = await fetch('/api/auth/sign-in/magic-link', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: parsed.data,
          callbackURL,
          errorCallbackURL: '/sign-in',
        }),
      });

      if (response.ok) {
        setSentTo(parsed.data);
      } else {
        setProblem(problemFromStatus(response.status));
      }
    } catch {
      setProblem(problemFromStatus(null));
    } finally {
      setSending(false);
    }
  }

  if (sentTo !== undefined) {
    return (
      <div role="status" tabIndex={-1} ref={status}>
        <h2>Check your email</h2>
        <p>
          We sent a sign-in link to <strong>{sentTo}</strong>. It works once and
          expires in a few minutes.
        </p>
        <Button
          onClick={() => {
            returning.current = true;
            setSentTo(undefined);
            setProblem(undefined);
          }}
        >
          Use a different email
        </Button>
      </div>
    );
  }

  return (
    <>
      {signedOutNote ? (
        <p role="status" tabIndex={-1} ref={note}>
          You are signed out.
        </p>
      ) : null}
      <form onSubmit={onSubmit} noValidate>
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          ref={input}
          error={problem === 'invalid_email' ? problemText(problem) : undefined}
        />
        {problem !== undefined && problem !== 'invalid_email' ? (
          <FormError ref={alert} tabIndex={-1}>
            {problemText(problem)}
          </FormError>
        ) : null}
        <Button type="submit">
          {sending ? 'Sending…' : 'Email me a link'}
        </Button>
      </form>
    </>
  );
}
