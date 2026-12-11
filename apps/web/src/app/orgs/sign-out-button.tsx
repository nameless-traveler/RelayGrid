'use client';

import { Button, FormError } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/**
 * Ends the session through the web origin (ADR 0009), then goes to the
 * sign-in page. `router.refresh()` drops what the router kept of the signed-in
 * pages. If the request fails the visitor stays signed in, and the message
 * takes focus.
 */
export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failed) {
      message.current?.focus();
    }
  }, [failed]);

  async function signOut() {
    if (busy) {
      return;
    }

    setBusy(true);
    setFailed(false);

    try {
      const response = await fetch('/api/auth/sign-out', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });

      if (response.ok) {
        router.replace('/sign-in?signed-out=1');
        router.refresh();
        return;
      }
    } catch {
      // Handled below, the same as a refusal.
    }

    setFailed(true);
    setBusy(false);
  }

  return (
    <div>
      <Button onClick={signOut}>{busy ? 'Signing out…' : 'Sign out'}</Button>
      {failed ? (
        <FormError ref={message} tabIndex={-1}>
          We could not sign you out. Try again.
        </FormError>
      ) : null}
    </div>
  );
}
