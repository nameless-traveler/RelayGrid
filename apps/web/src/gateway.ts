/**
 * What the web server does between the browser and the API: it forwards the
 * API's paths ([ADR 0009](../../../docs/adr/0009-serve-web-and-api-from-one-origin.md))
 * and adds baseline security headers to the web app's own responses (pages and
 * routes), not to responses forwarded from the API or to proxy errors.
 * `next.config.ts` wires both in; they live here so unit tests can reach them.
 */

interface Header {
  key: string;
  value: string;
}

interface Rewrite {
  source: string;
  destination: string;
}

/**
 * Paths the API serves, and so the only ones forwarded. Every other path is a
 * page of the web app. Keep this list in step with the API's route prefixes.
 */
const apiPathPrefixes = ['/api/auth', '/v1'] as const;

/**
 * Forwards each API path prefix to the API at `apiInternalUrl`, so the browser
 * only ever talks to the web origin: the session cookie is first-party and the
 * API needs no CORS. `next build` evaluates this and bakes the result into the
 * build output, so changing the URL means building again.
 */
export function apiRewrites(apiInternalUrl: string): Rewrite[] {
  const target = apiInternalUrl.replace(/\/+$/, '');

  return apiPathPrefixes.map((prefix) => ({
    source: `${prefix}/:path*`,
    destination: `${target}${prefix}/:path*`,
  }));
}

/**
 * Baseline response headers. The Content-Security-Policy here only forbids
 * framing; the full, nonce-based policy comes with the first interactive pages
 * (see ADR 0009), and replaces this one.
 */
export function securityHeaders(): Header[] {
  return [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    },
    // Both frame headers on purpose: `frame-ancestors` is the current standard,
    // `X-Frame-Options` covers browsers that ignore it.
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  ];
}
