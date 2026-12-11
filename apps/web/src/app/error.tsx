'use client';

import { Button } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { startTransition, useEffect, useRef } from 'react';

/**
 * Shown when a page throws, for example when the API cannot be reached. It
 * never shows the error itself: only a digest reaches the browser, and the
 * server log has the rest. Focus moves to the heading, as on any page change.
 *
 * "Try again" refreshes the route as well as resetting the boundary: `reset()`
 * alone re-renders what the server already sent, so a failure on the server
 * (the API was down) would show again even after the API is back.
 */
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <main>
      <h1 ref={heading} tabIndex={-1}>
        Something went wrong
      </h1>
      <p>
        We could not load this page. You are not signed out. Try again in a
        moment.
      </p>
      <Button
        onClick={() => {
          startTransition(() => {
            router.refresh();
            reset();
          });
        }}
      >
        Try again
      </Button>
    </main>
  );
}
