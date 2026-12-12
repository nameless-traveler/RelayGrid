/**
 * The Content-Security-Policy of the web app's pages
 * ([ADR 0009](../../../docs/adr/0009-serve-web-and-api-from-one-origin.md)).
 * `proxy.ts` builds one per request, because the nonce in it must be new for
 * every response.
 *
 * - Scripts run only with the request's nonce (Next.js adds it to its own
 *   scripts), and `'strict-dynamic'` lets those scripts load the rest. There is
 *   no `'unsafe-inline'`.
 * - `connect-src 'self'` is enough because the browser only talks to the web
 *   origin, which forwards the API's paths.
 * - Development adds `'unsafe-eval'`, which React needs there to rebuild
 *   server error stacks in the browser, and `'unsafe-inline'` for styles,
 *   because the dev server injects `<style>` tags without a nonce (seen in
 *   Chromium: 70 violations on one page, none in production). Production has
 *   neither, and scripts never get `'unsafe-inline'`.
 */

/** 128 random bits, base64 encoded: unguessable and new for every request. */
export function createNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
    'base64',
  );
}

export function contentSecurityPolicy({
  nonce,
  development,
}: {
  nonce: string;
  development: boolean;
}): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    `style-src 'self'${development ? " 'unsafe-inline'" : ''}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
