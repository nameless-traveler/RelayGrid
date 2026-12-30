'use client';

import { invitationAcceptedResponseSchema } from '@relaygrid/contracts';
import { Button, FormError } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/** Joins the organization, once the visitor presses the button. */
export function AcceptInvitation({ token }: { token: string }) {
  const router = useRouter();
  const [failure, setFailure] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failure !== undefined) alert.current?.focus();
  }, [failure]);

  async function accept() {
    if (sending) return;

    setSending(true);
    setFailure(undefined);

    try {
      const response = await fetch('/v1/invitations/accept', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });

      if (response.status === 200) {
        const { organization } = invitationAcceptedResponseSchema.parse(
          await response.json(),
        );
        router.replace(`/orgs/${organization.slug}`);
        return;
      }

      // Signed out, used, or withdrawn since: the page says which.
      if ([401, 403, 404].includes(response.status)) {
        router.refresh();
      } else {
        setFailure('We could not add you. Try again.');
      }
    } catch {
      setFailure('We could not add you. Check your connection and try again.');
    }

    setSending(false);
  }

  return (
    <>
      <Button type="button" onClick={accept}>
        {sending ? 'Joining…' : 'Accept invitation'}
      </Button>
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failure}
        </FormError>
      ) : null}
    </>
  );
}
