import { NextResponse, type NextRequest } from 'next/server';

import { contentSecurityPolicy, createNonce } from './csp';

/**
 * Gives every page request its own Content-Security-Policy and nonce. The
 * policy goes on the request too, as the Next.js guide does, where Next.js
 * reads the nonce to put on the scripts it renders (the review found that
 * Next.js 16.5.0 also takes it from the response header, so this is the
 * documented route, not a proven need). Pages must render per request for
 * that, which is why the root layout opts in. Setting the header replaces
 * anything the client sent.
 */
export function proxy(request: NextRequest) {
  // The app has no server actions. Next.js would answer one by logging the
  // header that names it, which is whatever the caller wrote.
  if (request.headers.has('next-action')) {
    return new NextResponse(null, { status: 404 });
  }

  const policy = contentSecurityPolicy({
    nonce: createNonce(),
    development: process.env.NODE_ENV === 'development',
    storageOrigin: process.env.STORAGE_ORIGIN,
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);

  return response;
}

// Every request except the paths forwarded to the API (`/api/auth`, `/v1`; keep
// in step with `apiPathPrefixes` in gateway.ts, a test checks it), the two
// health routes, and static files. The exclusions are anchored so that nothing
// that merely starts the same way (`/api/x`, `/health/x`) slips past: such a
// path serves a page, and a page without the policy would take any nonce the
// client sends. Prefetches are not skipped either: a
// `purpose` or `next-router-prefetch` header is client-controlled, and a
// request that sets one can still be answered with a full HTML page.
export const config = {
  matcher: [
    '/((?!api/auth(?:/|$)|v1(?:/|$)|health/(?:live|ready)$|_next/static/|_next/image(?:/|$)).*)',
  ],
};
