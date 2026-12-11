# ADR 0009: Serve the web app and the API from one origin

- **Status:** Accepted
- **Date:** 2026-12-07
- **Owners:** @nameless-traveler

## Context

The sign-in pages (RG-003) need to call the API, and the session cookie has to reach it. The API sends no CORS headers and nothing decides where the cookie lives. `docs/agent-context/NEXT_TASK.md` proposed one public origin with rewrites, or separate `app.` and `api.` subdomains with credentialed CORS and a parent-domain cookie. The owner chose one origin.

## Decision

The browser talks only to the web origin. The Next.js app forwards `/api/auth/*` and `/v1/*` to the API (`rewrites()` in `apps/web/next.config.ts`; the paths are listed in `apps/web/src/gateway.ts`). Every other path is a page.

- **Cookie and CORS:** the session cookie is first-party to the web origin, the API needs no CORS, and no cross-site request surface is added.
- **Magic links:** `AUTH_BASE_URL` is the public web origin, so a link in an email opens `<web origin>/api/auth/magic-link/verify` and is forwarded. `WEB_BASE_URL` has the same value: it receives the redirect after sign-in and is the only origin allowed to call the sign-in endpoints.
- **The API's address is server-only:** the web app reads it from `API_INTERNAL_URL`, never from a `NEXT_PUBLIC_` variable, so the browser does not learn where the API listens. `NEXT_PUBLIC_API_BASE_URL` is removed.
- **It is read at build time.** `next build` evaluates the rewrites once and bakes the destination into `.next/routes-manifest.json`. `API_INTERNAL_URL` must therefore be set in the environment of the build step (CI, the image build, `pnpm build` locally); a missing or malformed value fails the build with a message naming it. Changing it when the server starts changes nothing: rebuild. The start-up check in `apps/web/src/startup.ts` still requires the variable at runtime, as a guard that the runtime environment was not forgotten, not as the source of the routing.
- **Baseline security headers** are added to the web app's own responses (`securityHeaders()` in `gateway.ts`): `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy` that turns off camera, microphone, geolocation, payment, and USB, and frame protection (`X-Frame-Options: DENY` plus `Content-Security-Policy: frame-ancestors 'none'`).

### Content-Security-Policy plan

The policy above only forbids framing. Next.js pages already carry inline scripts (hydration and the server-component payload), so a strict `script-src` needs a nonce on each script, which a static header cannot supply. The plan, to be carried out with the first interactive pages (`rg-003/web-sign-in`):

1. Add `apps/web/src/proxy.ts` (the request hook that Next.js 16 calls `proxy`, formerly `middleware`) that makes a nonce per request and sets `Content-Security-Policy` on page responses: `default-src 'self'`, `script-src 'self' 'nonce-…' 'strict-dynamic'`, `style-src 'self'` (the Radix primitives set inline `style` attributes, which this blocks, so expect to allow them with `style-src-attr` or a nonce), `img-src 'self' data:`, `font-src 'self'`, `connect-src 'self'` (enough because the API is same-origin), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`. Development needs `'unsafe-eval'` as well.
2. Remove the static `Content-Security-Policy` entry from `gateway.ts` in the same change, so there is one policy, not two that intersect.
3. Ship it as `Content-Security-Policy-Report-Only` first, read the console output while using the pages, then enforce.
4. Accept the cost: a nonce means pages render per request, not as static files.

This plan has not been tried yet; the change that carries it out confirms the details against the built app.

## Consequences

- No CORS, no cross-subdomain cookie, and the cookie's `SameSite` default is enough.
- **A long-lived stream is buffered by default.** Tried here with a stand-in event stream (one event per second) behind the built app: direct to the stand-in, and through the web app without `Accept-Encoding`, each event arrived on time; through the web app with `Accept-Encoding: gzip`, which browsers send, the events arrived in two batches, the second four seconds in. Next.js compresses responses by default and that buffers the stream. The later notification stream must be tested through the web origin and may need `compress: false` (with compression left to whatever fronts the app) or a route that does not pass through the rewrite.
- Every deployment needs the build to know the API's internal address, and moving the API means rebuilding the web app.
- Sign-in and API traffic crosses the web server, which becomes part of the request path and of its availability.
- **Headers do not reach forwarded API responses.** Next.js applies `headers()` to pages and its own routes, not to responses proxied through a rewrite (seen on the built app: `/v1/me` answered without them while `/` and the 404 page carried them). The API's JSON responses therefore need their own `X-Content-Type-Options`; that is a follow-up in the API, not part of this change.
- **The API sees the web server as its client, and a client-sent `X-Forwarded-For` is not replaced.** A check in review (not reproduced here) saw a spoofed address stored as the session's `ip_address`. Anything keyed on the client address (Better Auth's rate limit is on by default in production, logs, the session record) would share one bucket across all users or be bypassable until the API is told which forwarded address to trust and the web server sets it itself. Not configured and not tested here; it must be settled before a deployment.
- **When the API is down the web app answers `500` with the plain text `Internal Server Error`** for forwarded paths (seen on the built app): not the [ADR 0007](0007-standard-api-error-body-and-cursor-pagination.md) body, no correlation ID, no security headers. `/health/ready` on the web app stays `200`, because it does not check the API, so a probe of it does not show that sign-in is impossible. Pages that call the API must handle this answer: `requireUser()` throws for it and `src/app/error.tsx` shows a page for it, and a signed-in visitor is not sent back to sign in (seen on the built app with the API stopped, and Try again recovering once it was back).
- **A sign-in token reaches the web server's log when forwarding fails.** With the API down, Next.js logged `Failed to proxy` followed by the full URL of `/api/auth/magic-link/verify`, token included (seen on the built app). The token is single-use and lives five minutes, and the API's own request log already records it, but it is a credential: keep these logs restricted and revisit when logging is designed.
- `Strict-Transport-Security` belongs to whatever terminates TLS in front of the web app and is decided with the deployment, not here.

## Alternatives considered

- **Separate subdomains with CORS and a parent-domain cookie:** keeps the web server out of the API path, but needs a tested CORS allow-list with credentials, a cookie shared by every subdomain, and a cross-site request surface the rewrite design does not have.
- **`NEXT_PUBLIC_API_BASE_URL` as the rewrite target:** works, but publishes the API's internal address to every browser and suggests the browser can call the API directly, which the cookie design does not support.
- **A reverse proxy in front of both:** equivalent for the browser and would make the headers uniform, but adds a component to run locally and in CI for no gain at this size. It stays an option if the web server should not carry API traffic.

## Implementation notes

- Implemented in RG-003 step 2 (`rg-003/web-api-access`).
- Checked on the built app: the rewrites in `routes-manifest.json`, a build that fails without `API_INTERNAL_URL`, the headers on `/`, and a sign-in through the web origin (link, redirect, cookie, `/v1/me`, sign-out). CI repeats the header check (on `/` and `/health/live`) and sends the sign-in request through the web origin, but it only checks that an email arrives for the right address; that the link points at the web origin was checked by hand, so a revert of `AUTH_BASE_URL` would not fail CI. A follow-up should read the link from Mailpit and follow it.
