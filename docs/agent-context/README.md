# Relaygrid — Working Context

Keep this handoff short. Record only the product boundaries, implementation state, and decisions that affect current development. The project plan and backlog hold the full rationale and future scope.

## At a glance

**The reading order lives in one place: [`AGENTS.md`](../../AGENTS.md), "Read first".** Follow it, and do not read this file or [`docs/IMPLEMENTATION_BACKLOG.md`](../IMPLEMENTATION_BACKLOG.md) whole: open them only for the part you are changing. The full rationale is in [`docs/PROJECT_PLAN.md`](../PROJECT_PLAN.md); decisions are in [`docs/adr/`](../adr/README.md).

- **Goal:** build Relaygrid, a multi-tenant delivery-operations platform (see [Product](#product)). The owner builds it one small backlog step at a time, one branch and pull request per step, and wants a CI-green `main` after every step.
- **State and next task:** the foundation (tooling, CI, tenant isolation, authentication, API conventions, the outbox table, shared contracts, the OpenAPI document) is finished, and **no product workflow exists yet** (the initiative and workstream tables exist, but nothing uses them; no activity log, checkpoints, or dependencies). See [Current status](#current-status) and [`NEXT_TASK.md`](NEXT_TASK.md) for what is done and what comes next.
- **Settled decisions:** transactional outbox ([ADR 0001](../adr/0001-use-transactional-outbox.md)), row-level security as defense in depth ([0004](../adr/0004-use-postgresql-row-level-security-as-defense-in-depth.md)), active organization from the URL path ([0005](../adr/0005-select-active-organization-from-url-path.md)), hard delete with deactivated memberships ([0006](../adr/0006-hard-delete-delivery-records.md)), error body and cursor pagination ([0007](../adr/0007-standard-api-error-body-and-cursor-pagination.md)), outbox table, relay access, and retention ([0008](../adr/0008-outbox-table-relay-access-and-retention.md)). Open data-model questions live in [`docs/DATA_MODEL.md`](../DATA_MODEL.md).
- **How work ships:** the Hard rules in [`AGENTS.md`](../../AGENTS.md) and [`WORKFLOW.md`](WORKFLOW.md).

### Repository map

- `apps/api`: Fastify API. `src/auth/` (Better Auth behind the `AuthPort`), `src/organizations/` (routes, tenant context, guards), `src/http/` (error body, validation, pagination), `src/testing/` (tenant test harness), `src/server.ts` (assembly), `src/main.ts` (process entry).
- `.agents/skills/`: repeatable workflows for agents (sending a patch, break-checking tests), found through `INDEX.md`; see "Skills" in `AGENTS.md`.
- `apps/worker`: the BullMQ worker process. Today it serves health endpoints and holds the Redis connection (`src/redis.ts`); no queues or jobs yet.
- `apps/web`: Next.js App Router shell. `src/app/` (layout and page defaults, home page, `sign-in/` with its form and the texts for what can go wrong, `orgs/` (the guarded layout, sign-out, the page that lands a visitor in their first organization or shows the create-organization form, and `[orgSlug]/` for one organization), `error.tsx` (the page for a failure), `health/live` and `health/ready` routes), `src/session.ts` (`requireUser()`), `src/api-server.ts` (asks the API as the visitor, from the web server) and `src/organizations.ts` (the visitor's organizations), `src/instrumentation.ts` and `src/startup.ts` (validate the environment when the server starts and exit with code 1 if it is invalid), `src/environment.ts`, `src/gateway.ts` (the API paths the web app forwards and its baseline security headers), `src/proxy.ts` and `src/csp.ts` (the per-request Content-Security-Policy and nonce for pages), `next.config.ts`, `e2e/` and `playwright.config.ts` (the browser flow test).
- `packages/db`: Drizzle schema and SQL migrations (`drizzle/`), `withContext` (tenant context for row-level security), `withOutbox`, repositories, and `@relaygrid/db/testing` (`createTestDatabase`).
- `packages/contracts`: zod request and response schemas plus the OpenAPI builder; `openapi/v1.json` is generated.
- `packages/config` (typed environment parsing), `packages/observability` (logger, readiness), `packages/design-system` (design tokens and component styles in `src/styles.css`, exported as `@relaygrid/design-system/styles.css`; the Radix-based primitives in `src/components.tsx`), and `packages/domain` (a placeholder).
- `infra/docker-compose.yml` (PostgreSQL, Redis, Mailpit, RustFS) and `.github/workflows/ci.yml`.

## Current status

- **Active milestone:** Milestone 1 (identity and tenant safety). RG-003 and RG-004 are done (RG-003 ended with the browser flow test); RG-005 (initiatives and workstreams) is in progress: its initiative and workstream tables are done; the activity log, the API, and the screens are next (steps in [`NEXT_TASK.md`](NEXT_TASK.md)).
- **Done:** RG-001 (monorepo, tooling, CI), RG-002 (local Docker services, typed configuration, structured logging, health endpoints), RG-003 (database foundation, Better Auth magic-link sign-in, organizations with roles and the tenant context, the cross-tenant harness, and the web app: shell, API access and security headers, design tokens, sign-in, sign-out, onboarding, and the browser flow test), and RG-004 steps 1 to 3 (error body and pagination; outbox table, `withOutbox`, and the worker's Redis readiness; shared contracts and the generated OpenAPI document). Per-step detail is in the backlog.
- **Validated in GitHub Actions:** frozen install, format, lint, type check, unit tests, coverage thresholds, build, the OpenAPI freshness check, Compose startup (PostgreSQL, Redis, Mailpit, RustFS), migrations, integration tests, and API/worker/web health, web security-header, and sign-in smoke probes (the sign-in request goes through the web origin). Merge only after these checks pass.
- **Dependencies:** current as of the December 2026 Dependabot sweep (for example TypeScript 6, ESLint 10, Zod 4, Pino 10); exact versions live in `package.json` and `pnpm-lock.yaml`. `@types/node` stays on the Node 22 major to match the runtime.
- **Local services:** `pnpm services:up` waits up to 60 seconds for PostgreSQL and Redis health checks. PostgreSQL is 18 (see ADR 0003) and Redis is 8.
- **Storage image:** RustFS 1.0.7 provides local S3-compatible storage; endpoint, credentials, and ports are unchanged (see ADR 0002).
- **Database:** the CI workflow applies migrations and runs `pnpm test:integration` against the Compose PostgreSQL before starting the API and worker, and probes the API's `/health/ready`. Integration tests are not part of `pnpm test` or the coverage thresholds; they need `pnpm services:up` (PostgreSQL, and Redis for the worker's tests; `REDIS_URL` defaults to `redis://localhost:6379`).
- **Not implemented yet:** any product workflow, the outbox relay and every queue or job, the web pages after `/orgs/{orgSlug}` (anything beyond landing in, creating, and viewing an organization), and real email delivery.

### Conventions the code relies on

The rules that bind every task are in [`AGENTS.md`](../../AGENTS.md) ("Invariants (never break)"). This section says where they live in the code and adds the conventions that matter only for one subsystem.

- Request and response shapes live in `packages/contracts/src` (zod). A route parses its input with a contract schema, and `apps/api/src/contract.integration.test.ts` must cover each route's responses; add both when adding a route, and describe the route in `packages/contracts/src/openapi.ts` (then run `pnpm openapi:generate`); `apps/api/src/openapi.test.ts` fails when the document and the registered `/v1` routes differ. The auth endpoints under `/api/auth` belong to Better Auth and are not in the document yet; describe the ones the web pages use when they are built. `membershipRoles` is defined in both `contracts` and `db` (contracts must not depend on the database); the contract test fails if they differ. `GET /v1/me` returns only `id`, `email`, and `name`, not the whole Better Auth user.
- Error responses use the standard body from [ADR 0007](../adr/0007-standard-api-error-body-and-cursor-pagination.md): `{ error: { code, message, correlationId, fields? } }`. Throw `ApiError` (see `apps/api/src/http/errors.ts`) instead of replying by hand; [`docs/API_CONVENTIONS.md`](../API_CONVENTIONS.md) is the route-writing guide.
- Authentication lives in `apps/api/src/auth/`. Routes depend on the `AuthPort` interface, and Better Auth is used only inside `apps/api/src/auth/` (`better-auth.ts` builds it, and `plugin.ts` uses its Node header helper). The browser reaches the API only through the web origin, which forwards `/api/auth/*` and `/v1/*` ([ADR 0009](../adr/0009-serve-web-and-api-from-one-origin.md)), so `AUTH_BASE_URL` and `WEB_BASE_URL` are both the public web origin (links point at it; it is the redirect target and the only allowed caller). The web app reads the API's address from the server-only `API_INTERNAL_URL`, and `next build` bakes it in: it must be set for the build, not only at start-up.
- Better Auth skips its callback-URL and origin checks when it detects a test environment. `better-auth.ts` pins `disableOriginCheck: false` so the integration tests exercise the production protection; do not remove it.
- `better-auth.ts` is excluded from the unit-test coverage thresholds and is covered by `apps/api/src/auth/auth.integration.test.ts`. The CI smoke step also sends a real magic link and checks that Mailpit received it.
- The API and worker connect as the restricted `relaygrid_app` role; `pnpm db:migrate` (owner credentials) creates it and sets its password from `RUNTIME_ROLE_PASSWORD` ([ADR 0004](../adr/0004-use-postgresql-row-level-security-as-defense-in-depth.md)). Row-level security covers `organizations`, `memberships`, `outbox_events`, `initiatives`, and `workstreams`; a reference between tenant-owned tables is a composite foreign key that includes `organization_id`, because foreign-key checks bypass row-level security ([`DATA_MODEL.md`](../DATA_MODEL.md)); every query goes through `withContext(db, { userId, organizationId }, ...)` in `packages/db`. New tenant-owned tables need their own policies in their migration.
- The `relaygrid_app` role is cluster-wide, so its password is shared by every database on the server. Integration tests that call `setRuntimeRolePassword` must use `RUNTIME_ROLE_PASSWORD` (default `relaygrid_app`) or restore it afterwards; otherwise the API started later in CI, or the one running locally, fails to sign in and `/health/ready` answers `503`. Local checks on a trust-auth PostgreSQL cannot show this; use password authentication.
- Organization routes live in `apps/api/src/organizations/`. Everything under `/v1/orgs/:orgSlug` is registered in one scoped plugin whose hooks run `requireSession`, then `requireMember` (membership from the slug, `404` otherwise, never `403`), then `rejectClientOrganizationId` (`400` if `organization_id` or `organizationId` is in the query or body). Handlers read `getTenant(request)` only, and add `requireRole(...)` for role-limited actions. Add new tenant routes inside that plugin so they cannot skip a guard.
- Role rules so far: any active member may `GET /v1/orgs/:orgSlug`; only owners and operators may list members (`GET /v1/orgs/:orgSlug/members`). That is a conservative default chosen without a permission matrix; change the `requireRole` list in `routes.ts` if the product wants otherwise. Member listing exposes names and email addresses to those roles.
- Integration tests get their database from `createTestDatabase()` in `@relaygrid/db/testing` (owner and runtime connections, `drop()` to clean up). Tenant tests use `createTenantWorld()` in `apps/api/src/testing/tenant-harness.ts`: real database, routes, and row-level security, with only sign-in faked. **Adding a tenant route:** register it inside the scoped plugin, then add it to `tenantRouteSpecs` in `apps/api/src/organizations/tenant-isolation.integration.test.ts` with the roles allowed to call it. The matrix then checks 401, 404 for non-members and removed members (identical to a missing slug), 403 per role, rejection of a client-sent organization id, a user with different roles in two organizations, and that no response contains another organization's data. A route with no declaration fails the first test. If a route needs another path parameter or fixture data, extend the harness first.
- The web app (`apps/web`) is built by Next.js (`next build`, Turbopack), not `tsc`, so its `tsconfig.json` differs from the other apps (`Bundler` resolution, `noEmit`, JSX). Turbopack does not map a `.js` import to its `.ts` source, so files that Next.js bundles import siblings without a suffix (as `src/instrumentation.ts` does); files only the tests and the type check read may keep the `.js` suffix. `next-env.d.ts` is generated and ignored. `src/instrumentation.ts` calls `src/startup.ts` on the Node.js runtime only (so the Edge compile never sees `process.exit`); it validates the environment at server start, exits the process with code 1 when it is invalid (Next.js would otherwise keep serving 500s), and skips `next build`, so building needs no `.env`; the health routes (`/health/live` and `/health/ready`, port 3000) answer the same body because the web app has no dependencies to check.

### Open follow-ups

- A visitor who already belongs to an organization has no way to create another from the web app: `/orgs` redirects to the first one. The API allows it (`POST /v1/orgs`), and the slug `new` is reserved for a future `/orgs/new` page.
- Web Content-Security-Policy ([ADR 0009](../adr/0009-serve-web-and-api-from-one-origin.md)): the policy allows no inline styles in production, and two things would write them. The `VisuallyHidden` primitive (Radix sets a `style` attribute; no page uses it yet) needs a class instead before its first use. Next.js's built-in page for an error in the root layout (`global-error`) also writes inline styles, so such an error shows unstyled; it has not been replaced or rendered here (the 404 page is replaced). The browser flow test runs every page it reaches under the enforced policy, so a violation that stops a script or style on those pages fails it; CI also checks the header and the nonce on the page's scripts.
- `/health/ready` checks PostgreSQL on both processes and Redis on the worker (`apps/worker/src/redis.ts`). The API has no Redis client, so it does not check Redis; add the check when the API starts using Redis. The worker's connection is created with `maxRetriesPerRequest: null`, which BullMQ requires, so the queue code can reuse it. Neither process handles `SIGTERM` yet, so `close()` on the database and Redis connections runs only when the Fastify server is closed (by tests); add signal handling with the BullMQ worker.
- The outbox relay is not built: events accumulate in `outbox_events` and nothing consumes or deletes them yet. Its design (a narrow `relaygrid_relay` login role, `FOR UPDATE SKIP LOCKED` claiming, 14-day retention of delivered events, at-least-once delivery) is in [ADR 0008](../adr/0008-outbox-table-relay-access-and-retention.md).
- Role coverage gap: every role has an allowed action, but owners and operators have no denied action yet because no route is limited to owners. Add one when the first owner-only feature lands.
- `pnpm typecheck` does not check `*.test.ts` files in `apps/api` (its tsconfig excludes them). A one-off check shows type errors in `src/auth/mailer.test.ts` (2) and `src/auth/plugin.test.ts` (4), where mocks are typed too loosely. Fix them, then include the tests in the type check.
- Open decisions for the owner (SMTP provider, brand identity) are in [`NEXT_TASK.md`](NEXT_TASK.md); how the web app reaches the API is settled by ADR 0009.
- Web app in front of the API (all in [ADR 0009](../adr/0009-serve-web-and-api-from-one-origin.md)): forwarded API responses carry none of the web app's security headers, so the API should set at least `X-Content-Type-Options: nosniff` itself; a client-sent `X-Forwarded-For` is not replaced and the API sees the web server as its client, so settle trusted forwarded addresses before anything depends on the client IP; Next.js compression buffers a long-lived stream, so test the notification stream through the web origin; the web app answers `500` plain text when the API is down and its `/health/ready` does not check the API; a sign-in token reaches the web server's log when forwarding fails; Also to update when next touched: the OpenAPI `servers` entry (`http://localhost:4000`, "Local development") in `packages/contracts/src/openapi.ts`.
- Signed-in web pages: a page under `apps/web/src/app/orgs/` calls `requireUser()` (`src/session.ts`) and so does the layout above it, because a layout does not run again when the visitor moves between its pages. `requireUser()` sends the visitor's cookies to `GET /v1/me` from the web server (`getFromApi` in `src/api-server.ts`, which `src/organizations.ts` uses for the organization pages too); `401` goes to `/sign-in`, and any other failure throws so `src/app/error.tsx` shows instead of signing the visitor out. The API still enforces access to data. An error page's Try again must call `router.refresh()` as well as `reset()`, or a server failure shows again after the cause is gone.
- Web component tests run under the root Vitest config in jsdom (put `// @vitest-environment jsdom` on the first line of a `.test.tsx`) and need `@relaygrid/design-system` aliased in `vitest.config.ts`. Coverage includes `apps/web/src/**/*.{ts,tsx}` except `layout.tsx` and `page.tsx`, which must stay free of logic (move it into a tested function, as `problemFromLinkError` is); they are covered by the build, the type check, and the browser flow test. Next.js adds its own `role="alert"` route announcer to every page, so a browser test must pick the page's alert by class or text.
- Browser flow test: Playwright specs are `apps/web/e2e/*.e2e.ts` (the name keeps Vitest from picking them up; `playwright.config.ts` runs one worker with no retries, so a flaky test fails instead of hiding). They drive a **running** stack through the web origin (`WEB_BASE_URL`, default `http://localhost:3000`) and read the emailed link from Mailpit's HTTP API (`MAILPIT_URL`, default `http://127.0.0.1:8025`, `e2e/mailpit.ts`), so each run uses fresh email addresses and slugs and needs no cleanup. Steps use the keyboard only (`e2e/steps.ts`: `tabTo` fails when Tab does not reach a control, `expectAccessible` runs axe for WCAG 2.0 to 2.2 A and AA in light and dark); a new page or flow adds its steps there. Run it locally with the stack up as CI starts it, after `pnpm --filter @relaygrid/web exec playwright install chromium`, with `pnpm test:e2e`. CI runs it after the Mailpit check and fails the job on any axe violation. It covers Chromium only and does not replace a screen-reader check.
- `eslint.config.mjs` applies `jsx-a11y` (strict), `react-hooks`, and the Next.js core-web-vitals rules to `apps/web/**/*.{ts,tsx}` only. `jsx-a11y` declares a peer range up to ESLint 9 and works on ESLint 10 (a peer warning at install is expected). It is a partial check: it does not flag an unlabeled `<input>` or vague link text, so the keyboard and axe browser flow test is the real accessibility gate.
- The agent sandbox has no Docker daemon, so local database checks ran on PostgreSQL 16 while CI runs 18, which is the reference. Assert behavior rather than version-specific SQLSTATEs: for example, a refused `ON DELETE RESTRICT` is `23001` on 18 and `23503` on 16.
- `packages/db` is outside the unit-test coverage thresholds. Its behavior is covered by `pnpm test:integration`; revisit if it gains pure logic worth measuring.
- Confirm the full gate and Compose stack on a permanent local Node 22 / pnpm 10 / Docker toolchain; CI is currently the only verified environment.
- Optional: replace `pnpm/action-setup` with its successor `pnpm/setup` when convenient.

## Merging and dependency updates

- **Merging:** the owner opens each pull request (a draft on the first push, so CI runs early) and squash-merges after CI is green. Agents never push or open pull requests; see [`AGENTS.md`](../../AGENTS.md) and [`WORKFLOW.md`](WORKFLOW.md).
- **Dependabot** opens weekly update PRs (npm, GitHub Actions, Compose images). It ignores `@types/node` major bumps and PostgreSQL major bumps on purpose. Merge its PRs one at a time after green CI. `@dependabot rebase` is unreliable; use GitHub's **Update branch** button instead.

## Required local environment

- Node.js 22 or later
- Corepack with pnpm 10 or later
- Docker Desktop or Docker Engine with the Compose v2 plugin

The workspace and CI commands assume all three are available. CI is the reference environment; install the same versions locally before relying on local validation.

PostgreSQL 18 images keep data under `/var/lib/postgresql/18/docker`, so Compose mounts the parent directory with the volume `postgres-18-data`. After pulling changes that touch the database image, run `pnpm services:down` before `pnpm services:up`.

## Product

Relaygrid helps cross-functional teams manage deadline-driven initiatives through dependencies, readiness checks, decisions, and visible delivery risk.

The core records are initiatives, workstreams, checkpoints, dependency edges, readiness checks, decision records, risk signals, activity events, and notifications. The product centers on a delivery map and readiness review, then guides each contributor to the next useful action.

The delivery order (milestones and items) is in [`docs/IMPLEMENTATION_BACKLOG.md`](../IMPLEMENTATION_BACKLOG.md).

## Architecture to preserve

Background for the rules in [`AGENTS.md`](../../AGENTS.md) ("Invariants (never break)"), which win if the two ever disagree.

- pnpm/Turborepo monorepo: Next.js web app, Fastify API, and BullMQ worker.
- Shared packages: `domain`, `db`, `contracts`, `design-system`, `config`, and `observability`.
- PostgreSQL is the source of truth; Redis supports queues and cache.
- API resources are versioned REST with Zod validation and OpenAPI contracts.
- Every tenant-owned record has an `organization_id`; authorization is organization-scoped RBAC.
- Business mutations persist their outbox event in the same transaction. Workers deliver notifications and SSE updates.
- Domain rules stay framework-independent: `route → schema/auth → use case → repository/transaction → domain event → outbox`.

Draft design notes for RG-003 onward: [`docs/DATA_MODEL.md`](../DATA_MODEL.md) and [`docs/TENANT_ISOLATION.md`](../TENANT_ISOLATION.md).

## Invariants

The rules that bind every task, including the dependency-graph and activity-event rules, are stated in [`AGENTS.md`](../../AGENTS.md) ("Invariants (never break)"). Beyond those:

- Risk and readiness summaries are reproducible from authoritative records.
- Keep tenant scoping explicit at every data-access boundary.

## Keeping this handoff current

The commands to run before sending a change are in [`WORKFLOW.md`](WORKFLOW.md) ("The gate"); there is no second copy. Root `AGENTS.md` directs new coding agents (`CLAUDE.md` imports it, because Claude Code loads `CLAUDE.md`, not `AGENTS.md`; keep the rules in `AGENTS.md` only). Update this handoff whenever the active milestone, architecture, quality gate, delivery sequence, or workflow changes.
