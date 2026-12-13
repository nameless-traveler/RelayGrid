'use client';

import { Button, FormError, Link, TextField } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import {
  checkOrganization,
  failureText,
  outcomeFromResponse,
  slugFromName,
  type Failure,
  type FieldProblems,
} from './create-organization';

/**
 * Creates the visitor's first organization through the web origin (ADR 0009).
 * The slug follows the name until the visitor edits it (and again once they
 * empty it). Field problems sit next to their input and focus goes to the
 * first one; any other failure is a message that takes focus. When it works,
 * the visitor is sent to the new organization, and a link stays as a fallback.
 */
export function CreateOrganizationForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [problems, setProblems] = useState<FieldProblems>({});
  const [failure, setFailure] = useState<Failure | undefined>();
  const [sending, setSending] = useState(false);
  const [created, setCreated] = useState<
    { name: string; slug: string } | undefined
  >();
  const nameInput = useRef<HTMLInputElement>(null);
  const slugInput = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = useRef<HTMLDivElement>(null);

  // The form is replaced by the confirmation, so focus would be lost; a
  // failure message is announced and focused like the sign-in form's.
  useEffect(() => {
    if (created !== undefined) {
      status.current?.focus();
    } else if (failure !== undefined) {
      alert.current?.focus();
    }
  }, [created, failure]);

  function focusFirst(found: FieldProblems) {
    (found.name !== undefined ? nameInput : slugInput).current?.focus();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) {
      return;
    }

    const checked = checkOrganization(name, slug);

    if ('problems' in checked) {
      setProblems(checked.problems);
      focusFirst(checked.problems);
      return;
    }

    setSending(true);
    setProblems({});
    setFailure(undefined);

    try {
      const response = await fetch('/v1/orgs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(checked.value),
      });
      const outcome = await outcomeFromResponse(response);

      if (outcome.kind === 'created') {
        setCreated(checked.value);
        router.replace(`/orgs/${checked.value.slug}`);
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
      <div role="status" tabIndex={-1} ref={status}>
        <p>
          Created <strong>{created.name}</strong>. Opening it…
        </p>
        <Link href={`/orgs/${created.slug}`}>Open {created.name}</Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <TextField
        label="Name"
        name="name"
        autoComplete="organization"
        required
        ref={nameInput}
        value={name}
        onChange={(event) => {
          const value = event.target.value;

          setName(value);

          if (!slugEdited) {
            setSlug(slugFromName(value));
          }

          setProblems((current) => ({
            name: undefined,
            slug: slugEdited ? current.slug : undefined,
          }));
        }}
        error={problems.name}
      />
      <TextField
        label="Slug (lowercase letters, numbers, hyphens)"
        name="slug"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        ref={slugInput}
        value={slug}
        onChange={(event) => {
          setSlug(event.target.value);
          setSlugEdited(event.target.value !== '');
          setProblems((current) => ({ ...current, slug: undefined }));
        }}
        error={problems.slug}
      />
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failureText(failure)}
        </FormError>
      ) : null}
      <Button type="submit">
        {sending ? 'Creating…' : 'Create organization'}
      </Button>
    </form>
  );
}
