# Next task: web sign-in and onboarding pages (RG-003, last criterion)

The API side of RG-003 is done. What is left is the acceptance criterion "authentication and onboarding paths are keyboard accessible", which needs a web app. The backlog entry is [RG-003](../IMPLEMENTATION_BACKLOG.md#rg-003-implement-authentication-and-organization-membership); RG-005 (initiatives and workstreams) follows.

## Where things stand

- **`apps/web` is a Next.js shell with API access** (steps 1 and 2, done). It has a layout, a placeholder home page, `/health/live` and `/health/ready`, rewrites that forward `/api/auth/*` and `/v1/*` to the API, baseline security headers (`src/gateway.ts`, wired in by `next.config.ts`; [ADR 0009](../adr/0009-serve-web-and-api-from-one-origin.md)), and startup validation of the server-only `API_INTERNAL_URL` that exits the process when it is invalid (`src/instrumentation.ts`, `src/startup.ts`); CI builds it and probes it. **`API_INTERNAL_URL` is needed at build time** (`next build` bakes the rewrites in), so a clean checkout builds with `API_INTERNAL_URL=http://localhost:4000 pnpm build` or after copying `apps/web/.env.example` to `apps/web/.env`. Lint covers React hooks, Next.js, and part of accessibility (`jsx-a11y` misses, for example, an unlabeled `<input>`), so the browser test in step 6 is the full accessibility check. `packages/design-system` has the neutral design tokens and component styles (`src/styles.css`: light and dark, one accent color, with a contrast and size test) and the primitives `Button`, `Link`, `TextField`, `FormError`, and `VisuallyHidden` (`src/components.tsx`, on Radix, with keyboard tests in jsdom); there is no browser test yet.
- **Planned stack** ([`PROJECT_PLAN.md`](../PROJECT_PLAN.md)): Next.js App Router, Tailwind CSS with CSS variables, Radix UI primitives, React Hook Form with Zod, TanStack Query. Target WCAG 2.2 AA: keyboard operable, visible focus, semantic structure, reduced motion, touch-friendly.
- **The API already provides everything the pages need:**
  - `POST /api/auth/sign-in/magic-link` with `{ email, callbackURL }` sends a link by email (Mailpit locally, <http://localhost:8025>). The link lives 5 minutes (`magicLinkLifetimeSeconds`). `callbackURL` must be under `WEB_BASE_URL`; anything else is refused with `403`.
  - `GET /api/auth/magic-link/verify?token=…&callbackURL=…` (the link itself) signs the user in, sets the session cookie, and redirects (`302`) to the callback URL. A first sign-in creates the user with a verified email.
  - `POST /api/auth/sign-out`; `GET /v1/me` returns `{ user: { id, email, name } }` or `401`.
  - `GET /v1/orgs` lists the caller's organizations with their role; `POST /v1/orgs` with `{ name, slug }` creates one (the caller becomes its owner) and answers `409 slug_taken` when the slug is in use; `GET /v1/orgs/{orgSlug}` reads one.
  - Every error is `{ error: { code, message, correlationId, fields? } }`. Show messages from `code` and `fields[].code`, never from `message` ([ADR 0007](../adr/0007-standard-api-error-body-and-cursor-pagination.md)).
  - `@relaygrid/contracts` has the shared zod schemas (`createOrganizationBodySchema`, `reservedSlugs`, `organizationResponseSchema`, `errorBodySchema`, …); use them for client-side validation and for typing responses. The full contract is [`packages/contracts/openapi/v1.json`](../../packages/contracts/openapi/v1.json). Better Auth's own endpoints are not in that document yet; add the ones the pages use to `packages/contracts/src/openapi.ts`.
- **Not in place:** real SMTP and a browser test runner. The API still sends no CORS headers, and needs none: the browser only calls the web origin (ADR 0009).

## Decisions to confirm with the owner

Decision 1 is made and recorded; the other two are proposals, not decisions. Ask once, as one question. Step 3 needs decision 3.

1. **How the web app reaches the API (and where the session cookie lives).** Decided: one public origin, with the web app forwarding the API's paths ([ADR 0009](../adr/0009-serve-web-and-api-from-one-origin.md)).
2. **SMTP provider.** Not needed to finish the pages: Mailpit serves local and CI, and `SMTP_HOST`, `SMTP_PORT`, and `MAIL_FROM` are already environment settings. Real delivery (Resend, Postmark, Amazon SES, or the owner's own SMTP) needs credentials and TLS settings (`SMTP_USER`, `SMTP_PASSWORD`, secure flag) and can wait until a deployment is planned. _Recommended:_ defer, and do not block on it.
3. **Look and feel.** _Recommended:_ a neutral, high-contrast token set (colors, type scale, spacing, focus ring, light and dark) in `packages/design-system`, with a few primitives built on Radix (`Button`, `TextField`, `FormError`, `Link`, `VisuallyHidden`). Brand name, colors, and logo are the owner's call; ship neutral tokens until they say otherwise.

## Suggested steps

One branch and one pull request each, in order. Each ends with the full gate from [`WORKFLOW.md`](WORKFLOW.md).

1. **Done:** `rg-003/web-bootstrap`: Next.js App Router in `apps/web` with the existing `loadWebConfiguration`, a minimal layout and home page, `build`/`lint`/`typecheck`/unit-test scripts that fit the Turborepo pipeline, CI wiring (build, and start the web app in the health-probe step), and the coverage thresholds kept. No visuals beyond the defaults.
2. **Done:** `rg-003/web-api-access`: rewrites for `/api/auth/*` and `/v1/*` to the server-only `API_INTERNAL_URL` (read at build time), baseline security headers, `AUTH_BASE_URL` and `WEB_BASE_URL` both the web origin, the CI sign-in smoke step going through the web origin, and ADR 0009 with the Content-Security-Policy plan. Left open on purpose (see ADR 0009 and the follow-ups in [`README.md`](README.md)): the API's own `X-Content-Type-Options`, since forwarded API responses carry none of the web app's headers, and trusted forwarded addresses. Step 4 carries out the CSP plan with the first interactive pages.
3. **Done:** `rg-003/web-design-tokens`: tokens and the first primitives in `packages/design-system`, delivered in two parts. Part 1: the tokens and their contrast and size check. Part 2 (`rg-003/web-primitives`): `Button`, `Link`, `TextField`, `FormError`, and `VisuallyHidden` on Radix, their component styles, and keyboard tests. Step 4 is the first to use them in a page.
4. `rg-003/web-sign-in`: email form, "check your email" state, expired-link and error states from `code`, sign-out, and a guard that sends signed-out visitors from app routes to sign-in. Focus moves to the status message after submit.
5. `rg-003/web-onboarding`: first sign-in with no organization shows a create-organization form (name, slug suggested from the name, field errors from `fields[].code`, `slug_taken` handled), then continues to `/orgs/{slug}`; a user with organizations lands in the first one.
6. `rg-003/web-browser-flow-test`: a Playwright test in CI that signs in through the Mailpit link, creates an organization, and does it using only the keyboard, plus an automated accessibility scan (axe). This closes the acceptance criterion; mark RG-003 done in the backlog in that pull request.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser.
