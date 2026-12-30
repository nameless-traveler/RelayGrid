'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** After the server answered with an error, which the browser does not retry. */
const retryAfterMilliseconds = 30_000;

/**
 * Reads the page again when the organization's change stream says something is
 * different. Only a visible tab listens: browsers allow few connections to one
 * site. The last value seen is kept across reconnections, so what happened in
 * between is noticed.
 */
export function LiveUpdates({ orgSlug }: { orgSlug: string }) {
  const router = useRouter();

  useEffect(() => {
    let source: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let seen: string | undefined;

    const close = () => {
      clearTimeout(retry);
      source?.close();
      source = undefined;
    };
    const connect = () => {
      close();

      if (document.visibilityState === 'hidden') return;

      source = new EventSource(
        `/v1/orgs/${encodeURIComponent(orgSlug)}/changes`,
      );
      source.addEventListener('version', (event) => {
        const { data } = event as MessageEvent<string>;

        if (seen !== undefined && data !== seen) router.refresh();
        seen = data;
      });
      // The visitor is no longer a member: read again, to show nothing.
      source.addEventListener('gone', () => {
        close();
        router.refresh();
      });
      source.addEventListener('error', () => {
        if (source?.readyState !== EventSource.CLOSED) return;
        close();
        retry = setTimeout(connect, retryAfterMilliseconds);
        void refreshIfShutOut();
      });
    };
    // A membership may end between two connections. Only a refusal reads the
    // page again: an outage must not replace a page someone is typing in.
    const refreshIfShutOut = async () => {
      const response = await fetch(
        `/v1/orgs/${encodeURIComponent(orgSlug)}`,
      ).catch(() => undefined);

      if (response?.status === 401 || response?.status === 404) {
        router.refresh();
      }
    };

    document.addEventListener('visibilitychange', connect);
    connect();

    return () => {
      document.removeEventListener('visibilitychange', connect);
      close();
    };
  }, [orgSlug, router]);

  return null;
}
