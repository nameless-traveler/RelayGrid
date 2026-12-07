# Next task: web sign-in and onboarding pages (RG-003, last criterion)

The API side of RG-003 is done. What is left is the acceptance criterion "authentication and onboarding paths are keyboard accessible", which needs a web app. The backlog entry is [RG-003](../IMPLEMENTATION_BACKLOG.md#rg-003-implement-authentication-and-organization-membership); RG-005 (initiatives and workstreams) follows.

## Where things stand

- **`apps/web` is a bare Next.js shell** (step 1, done). It has a layout, a placeholder home page, `/health/live` and `/health/ready`, and startup validation of `NEXT_PUBLIC_API_BASE_URL` that exits the process when it is invalid (`src/instrumentation.ts`, `src/startup.ts`); CI builds it and probes it. Lint covers React hooks, Next.js, and part of accessibility (`jsx-a11y` misses, for example, an unlabeled `<input>`), so the browser test in step 6 is the full accessibility check. There is no CSS, component, or browser test yet, and `packages/design-system` is an empty placeholder.
- **Planned stack** ([`PROJECT_PLAN.md`](../PROJECT_PLAN.md)): Next.js App Router, Tailwind CSS with CSS variables, Radix UI primitives, React Hook Form with Zod, TanStack Query. Target WCAG 2.2 AA: keyboard operable, visible focus, semantic structure, reduced motion, touch-friendly.
- **The API already provides everything the pages need:**
  - `POST /api/auth/sign-in/magic-link` with `{ email, callbackURL }` sends a link by email (Mailpit locally, <http://localhost:8025>). The link lives 5 minutes (`magicLinkLifetimeSeconds`). `callbackURL` must be under `WEB_BASE_URL`; anything else is refused with `403`.
  - `GET /api/auth/magic-link/verify?token=…&callbackURL=…` (the link itself) signs the user in, sets the session cookie, and redirects (`302`) to the callback URL. A first sign-in creates the user with a verified email.
  - `POST /api/auth/sign-out`; `GET /v1/me` returns `{ user: { id, email, name } }` or `401`.
  - `GET /v1/orgs` lists the caller's organizations with their role; `POST /v1/orgs` with `{ name, slug }` creates one (the caller becomes its owner) and answers `409 slug_taken` when the slug is in use; `GET /v1/orgs/{orgSlug}` reads one.
  - Every error is `{ error: { code, message, correlationId, fields? } }`. Show messages from `code` and `fields[].code`, never from `message` ([ADR 0007](../adr/0007-standard-api-error-body-and-cursor-pagination.md)).
  - `@relaygrid/contracts` has the shared zod schemas (`createOrganizationBodySchema`, `reservedSlugs`, `organizationResponseSchema`, `errorBodySchema`, …); use them for client-side validation and for typing responses. The full contract is [`packages/contracts/openapi/v1.json`](../../packages/contracts/openapi/v1.json). Better Auth's own endpoints are not in that document yet; add the ones the pages use to `packages/contracts/src/openapi.ts`.
- **Not in place:** CORS (the API sends no CORS headers), any decision on cookies across origins, real SMTP, and a browser test runner.

## Decisions to confirm with the owner

These are proposals, not decisions. Ask once, as one question. Step 1 did not depend on them; step 2 needs decision 1 and step 3 needs decision 3.

1. **How the web app reaches the API (and where the session cookie lives).**
   - _Recommended:_ one public origin. Next.js rewrites `/api/auth/*` and `/v1/*` to the API, so the cookie is first-party, no CORS is needed, and no cross-site request forgery surface is added. Set `AUTH_BASE_URL` to the web origin so magic links point at it. Streaming (the later notification stream) works through rewrites.
   - _Alternative:_ separate subdomains (`app.` and `api.`) with CORS that allows credentials and a cookie scoped to the parent domain (Better Auth's cross-subdomain cookies). More configuration, and the CORS allow-list must be tested.
   - Record the choice as `docs/adr/0009-…`.
2. **SMTP provider.** Not needed to finish the pages: Mailpit serves local and CI, and `SMTP_HOST`, `SMTP_PORT`, and `MAIL_FROM` are already environment settings. Real delivery (Resend, Postmark, Amazon SES, or the owner's own SMTP) needs credentials and TLS settings (`SMTP_USER`, `SMTP_PASSWORD`, secure flag) and can wait until a deployment is planned. _Recommended:_ defer, and do not block on it.
3. **Look and feel.** _Recommended:_ a neutral, high-contrast token set (colors, type scale, spacing, focus ring, light and dark) in `packages/design-system`, with a few primitives built on Radix (`Button`, `TextField`, `FormError`, `Link`, `VisuallyHidden`). Brand name, colors, and logo are the owner's call; ship neutral tokens until they say otherwise.

## Suggested steps

One branch and one pull request each, in order. Each ends with the full gate from [`WORKFLOW.md`](WORKFLOW.md).

1. **Done:** `rg-003/web-bootstrap`: Next.js App Router in `apps/web` with the existing `loadWebConfiguration`, a minimal layout and home page, `build`/`lint`/`typecheck`/unit-test scripts that fit the Turborepo pipeline, CI wiring (build, and start the web app in the health-probe step), and the coverage thresholds kept. No visuals beyond the defaults.
2. `rg-003/web-api-access`: implement decision 1 (rewrites or CORS), update `AUTH_BASE_URL`/`WEB_BASE_URL` documentation and the CI sign-in smoke step, write the ADR. Two things belong here. (a) Read the rewrite target from a **server-only** variable (for example `API_INTERNAL_URL`), not from `NEXT_PUBLIC_API_BASE_URL`: `next.config.ts` rewrites are evaluated at build time, so the docs must say which build and deploy step supplies it, and `NEXT_PUBLIC_API_BASE_URL` can then go. (b) Add baseline security headers in `next.config.ts` (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, frame protection) and write down the Content-Security-Policy plan (a nonce-based policy once pages carry scripts); test the headers against the built app.
3. `rg-003/web-design-tokens`: tokens and the first primitives in `packages/design-system`, with a keyboard and contrast check.
4. `rg-003/web-sign-in`: email form, "check your email" state, expired-link and error states from `code`, sign-out, and a guard that sends signed-out visitors from app routes to sign-in. Focus moves to the status message after submit.
5. `rg-003/web-onboarding`: first sign-in with no organization shows a create-organization form (name, slug suggested from the name, field errors from `fields[].code`, `slug_taken` handled), then continues to `/orgs/{slug}`; a user with organizations lands in the first one.
6. `rg-003/web-browser-flow-test`: a Playwright test in CI that signs in through the Mailpit link, creates an organization, and does it using only the keyboard, plus an automated accessibility scan (axe). This closes the acceptance criterion; mark RG-003 done in the backlog in that pull request.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser.
