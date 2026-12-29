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
- **Baseline security headers** are added to the web app's own responses (`securityHeaders()` in `gateway.ts`): `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy` that turns off camera, microphone, geolocation, payment, and USB, and `X-Frame-Options: DENY`. The `Content-Security-Policy` is not among them: it needs a nonce per request and is set by `proxy.ts` (below).

### Content-Security-Policy

Next.js pages carry inline scripts (hydration and the server-component payload), so a strict `script-src` needs a nonce on each script, which a static header cannot supply. `apps/web/src/proxy.ts` (the request hook that Next.js 16 calls `proxy`, formerly `middleware`) makes a nonce per request with `src/csp.ts` and sets `Content-Security-Policy` on page responses, and on the request too, as the Next.js guide does, where Next.js reads the nonce to put on the scripts it renders (the review found that 16.5.0 also takes it from the response header, so this is the documented route, not a proven need). The policy: `default-src 'self'`, `script-src 'self' 'nonce-…' 'strict-dynamic'`, `style-src 'self'`, `img-src 'self' data:`, `font-src 'self'`, `connect-src 'self'` (the API is same-origin) plus the origin in `STORAGE_ORIGIN`, added on 2026-12-27 because files go from the browser straight to object storage (that bucket, unlike the API, sends CORS headers for the web origin), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`. The static policy in `gateway.ts` is gone, so there is one policy, not two that intersect. The matcher skips only the forwarded API paths (`/api/auth`, `/v1`), the two health routes, and static files, each anchored so that a path that merely starts the same way (`/api/x`, `/health/x`) still gets the policy. Prefetches are not skipped: the headers that mark one are set by the client, and a request that sets one is still answered with a full page (found in review).

What trying it on the built app (Chromium, every page, with the keyboard) showed, against the plan:

- **No `style-src-attr` or `style-src` nonce was needed in production.** The pages written so far write no inline styles. The plan expected the Radix primitives to; only `VisuallyHidden` does (a `style` attribute), and no page uses it yet. Give it a class before it is used, or the policy will block it.
- **The built-in 404 page does write inline styles** (a `<style>` element and four `style` attributes), so `app/not-found.tsx` replaces it. The built-in page for an error in the root layout (`global-error`) writes inline styles too (read in Next.js's source, not rendered here), so such an error shows unstyled; it has not been replaced.
- **Development needs more:** `'unsafe-eval'` in `script-src` (as planned) and `'unsafe-inline'` in `style-src`, because the dev server injects `<style>` tags without a nonce (70 violations on one page; a nonce in `style-src` did not remove them). `connect-src 'self'` covers the hot-reload socket. Production has neither relaxation, and scripts never get `'unsafe-inline'`.
- **Every page renders per request.** A page built ahead of time has scripts without a nonce, which `'strict-dynamic'` blocks. `app/layout.tsx` exports `dynamic = 'force-dynamic'`; without it `/` and the 404 page were built as static files (seen in the build output) and CI's nonce check failed. This is the cost the plan accepted.
- **Enforced from the start, not report-only first.** Report-only only prints to the browser console here (there is no report endpoint), and enforcing prints the same violations, so the pages were read for violations with the policy enforced. If a report-only period is wanted, change the header name in `proxy.ts` (`X-Frame-Options` still forbids framing meanwhile).
- A script injected into the served HTML without the nonce, and an inline event handler, did not run and were reported; the same script with the real nonce ran.

CI checks, on `/`, `/sign-in`, the 404 page, `/api/x`, and a request with a prefetch header, that the page carries the policy and that every `<script>` on it has the policy's nonce, and that the nonce changes between requests. No browser test runs the policy in CI until the browser flow test (step 6).

## Consequences

- No CORS, no cross-subdomain cookie, and the cookie's `SameSite` default is enough.
- **A long-lived stream is buffered by default.** Tried here with a stand-in event stream (one event per second) behind the built app: direct to the stand-in, and through the web app without `Accept-Encoding`, each event arrived on time; through the web app with `Accept-Encoding: gzip`, which browsers send, the events arrived in two batches, the second four seconds in. Next.js compresses responses by default and that buffers the stream. The later notification stream must be tested through the web origin and may need `compress: false` (with compression left to whatever fronts the app) or a route that does not pass through the rewrite. The change stream (RG-009 step 6) sends `Cache-Control: no-transform`, which that compression respects: checked through the built web app with `Accept-Encoding`, events arrived as they were sent. Each visible tab holds one connection, and HTTP/1.1 allows six to a site, so serve production over HTTP/2.
- Every deployment needs the build to know the API's internal address, and moving the API means rebuilding the web app.
- Sign-in and API traffic crosses the web server, which becomes part of the request path and of its availability.
- **Headers do not reach forwarded API responses.** Next.js applies `headers()` to pages and its own routes, not to responses proxied through a rewrite (seen on the built app: `/v1/me` answered without them while `/` and the 404 page carried them). The API's JSON responses therefore need their own `X-Content-Type-Options`; that is a follow-up in the API, not part of this change.
- **The API sees the web server as its client, and a client-sent `X-Forwarded-For` is not replaced.** A check in review (not reproduced here) saw a spoofed address stored as the session's `ip_address`. Anything keyed on the client address (Better Auth's rate limit is on by default in production, logs, the session record) would share one bucket across all users or be bypassable until the API is told which forwarded address to trust and the web server sets it itself. Not configured and not tested here; it must be settled before a deployment. (Settled 2026-12-29: the API reads only the last value of the header named in `CLIENT_IP_HEADER`, which the front proxy writes; see [`OPERATIONS.md`](../OPERATIONS.md), "Client addresses".)
- **When the API is down the web app answers `500` with the plain text `Internal Server Error`** for forwarded paths (seen on the built app): not the [ADR 0007](0007-standard-api-error-body-and-cursor-pagination.md) body, no correlation ID, no security headers. `/health/ready` on the web app stays `200`, because it does not check the API, so a probe of it does not show that sign-in is impossible. Pages that call the API must handle this answer: `requireUser()` throws for it and `src/app/error.tsx` shows a page for it, and a signed-in visitor is not sent back to sign in (seen on the built app with the API stopped, and Try again recovering once it was back).
- **A sign-in token reaches the web server's log when forwarding fails.** With the API down, Next.js logged `Failed to proxy` followed by the full URL of `/api/auth/magic-link/verify`, token included (seen on the built app). The token is single-use and lives five minutes, and the API's own request log already records it, but it is a credential: keep these logs restricted and revisit when logging is designed.
- `Strict-Transport-Security` belongs to whatever terminates TLS in front of the web app and is decided with the deployment, not here.

## Alternatives considered

- **Separate subdomains with CORS and a parent-domain cookie:** keeps the web server out of the API path, but needs a tested CORS allow-list with credentials, a cookie shared by every subdomain, and a cross-site request surface the rewrite design does not have.
- **`NEXT_PUBLIC_API_BASE_URL` as the rewrite target:** works, but publishes the API's internal address to every browser and suggests the browser can call the API directly, which the cookie design does not support.
- **A reverse proxy in front of both:** equivalent for the browser and would make the headers uniform, but adds a component to run locally and in CI for no gain at this size. It stays an option if the web server should not carry API traffic.

## Implementation notes

- Implemented in RG-003 step 2 (`rg-003/web-api-access`); the Content-Security-Policy in step 4, part 4 (`rg-003/web-csp`).
- Checked on the built app: the rewrites in `routes-manifest.json`, a build that fails without `API_INTERNAL_URL`, the headers on `/`, and a sign-in through the web origin (link, redirect, cookie, `/v1/me`, sign-out). CI repeats the header check (on `/` and `/health/live`) and sends the sign-in request through the web origin, but it only checks that an email arrives for the right address; that the link points at the web origin was checked by hand, so a revert of `AUTH_BASE_URL` would not fail CI. A follow-up should read the link from Mailpit and follow it.
