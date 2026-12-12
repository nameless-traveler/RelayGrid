import type { Metadata } from 'next';
import NextLink from 'next/link';

export const metadata: Metadata = { title: 'Page not found' };

// Our own page, because the built-in one writes inline styles, which the
// Content-Security-Policy (src/csp.ts) does not allow.
export default function NotFound() {
  return (
    <main>
      <h1>Page not found</h1>
      <p>There is nothing at this address.</p>
      <p>
        <NextLink className="rg-link" href="/">
          Go to the home page
        </NextLink>
      </p>
    </main>
  );
}
