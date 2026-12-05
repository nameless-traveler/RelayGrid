# Relaygrid — Working Context

Keep this handoff short. Record only the product boundaries, implementation state, and decisions that affect current development. The project plan and backlog hold the full rationale and future scope.

## Start here (new agent)

- **Goal:** build Relaygrid, a multi-tenant delivery-operations platform (see [Product](#product)). The owner is building it incrementally, one small backlog step at a time, and wants a working, CI-green `main` after every step.
- **State:** the developer foundation (Milestone 0) is finished and all dependencies were refreshed on 2026-12-02. RG-003 steps 1 to 4 (database, magic-link sign-in, organizations with roles and tenant context, and the cross-tenant test harness) are done on the API side. No product workflow exists yet, and there is no web sign-in or onboarding page.
- **Next task:** the web sign-in and onboarding pages that finish RG-003 (keyboard accessible), then RG-005. The pages need decisions from the owner first: CORS and the session-cookie domain between the web app and the API, the SMTP provider for real magic-link email, and the look and feel (the `design-system` package is a placeholder). The plan is in [`docs/IMPLEMENTATION_BACKLOG.md`](../IMPLEMENTATION_BACKLOG.md#rg-003-implement-authentication-and-organization-membership).
- **Settled for RG-003:** row-level security ([ADR 0004](../adr/0004-use-postgresql-row-level-security-as-defense-in-depth.md)), active organization from the URL path ([ADR 0005](../adr/0005-select-active-organization-from-url-path.md)), and hard delete with deactivated memberships ([ADR 0006](../adr/0006-hard-delete-delivery-records.md)). Remaining open questions live in [`docs/DATA_MODEL.md`](../DATA_MODEL.md).
- **How work ships:** see [How changes ship](#how-changes-ship).

## Current status

- **Active milestone:** Milestone 1 (identity and tenant safety). In progress: RG-003 (API side done; only the web sign-in and onboarding pages remain). RG-004 is done.
- **Done:** RG-001 (monorepo, tooling, CI), RG-002 (local Docker services, typed configuration, structured logging, API/worker health endpoints), RG-003 step 1 (Drizzle schema and migration for users, organizations, and memberships; `pnpm db:migrate`; PostgreSQL-backed `/health/ready`), RG-003 step 2 (Better Auth magic-link sign-in on the API, sessions, and the `requireSession` guard on `GET /v1/me`), RG-003 step 3 (restricted runtime role and row-level security, `withContext`, organization create/list, and the `/v1/orgs/:orgSlug` tenant context with role checks), RG-003 step 4 (shared test database helper and the cross-tenant and role matrix), RG-004 step 1 (standard error body with correlation id, `parseRequest`, and keyset pagination helpers, with the members list as the first paginated endpoint), and RG-004 step 2 (the `outbox_events` table with row-level security, the append-only privileges, and `withOutbox`, first used when an organization is created; the worker's Redis connection, `/health/ready` check, and integration tests against real Redis), and RG-004 step 3 (`@relaygrid/contracts` holds the zod schemas for the error body, pagination, organizations, and `/v1/me`; the API uses them, and `apps/api/src/contract.integration.test.ts` checks real responses against them; the OpenAPI 3.1 document `packages/contracts/openapi/v1.json` is generated from them, and CI fails when it is stale).
- **Validated in GitHub Actions:** frozen install, format, lint, type check, unit tests, coverage thresholds, build, Compose startup (PostgreSQL, Redis, Mailpit, RustFS), and API/worker health probes. Merge only after these checks pass.
- **Dependencies:** current as of the December 2026 Dependabot sweep (for example TypeScript 6, ESLint 10, Zod 4, Pino 10); exact versions live in `package.json` and `pnpm-lock.yaml`. `@types/node` stays on the Node 22 major to match the runtime.
- **Local services:** `pnpm services:up` waits up to 60 seconds for PostgreSQL and Redis health checks. PostgreSQL is 18 (see ADR 0003) and Redis is 8.
- **Storage image:** RustFS 1.0.7 provides local S3-compatible storage; endpoint, credentials, and ports are unchanged (see ADR 0002).
- **Database:** the CI workflow applies migrations and runs `pnpm test:integration` against the Compose PostgreSQL before starting the API and worker, and probes the API's `/health/ready`. Integration tests are not part of `pnpm test` or the coverage thresholds; they need `pnpm services:up` (PostgreSQL, and Redis for the worker's tests; `REDIS_URL` defaults to `redis://localhost:6379`).
- **Not implemented yet:** any product workflow. `domain`, `design-system`, and `web` are placeholders; `db` holds the identity tables and `outbox_events`.

### Open follow-ups

- Request and response shapes live in `packages/contracts/src` (zod). A route parses its input with a contract schema, and `apps/api/src/contract.integration.test.ts` must cover each route's responses; add both when adding a route, and describe the route in `packages/contracts/src/openapi.ts` (then run `pnpm openapi:generate`); `apps/api/src/openapi.test.ts` fails when the document and the registered `/v1` routes differ. The auth endpoints under `/api/auth` belong to Better Auth and are not in the document yet; describe the ones the web pages use when they are built. `membershipRoles` is defined in both `contracts` and `db` (contracts must not depend on the database); the contract test fails if they differ. `GET /v1/me` returns only `id`, `email`, and `name`, not the whole Better Auth user.
- `/health/ready` checks PostgreSQL on both processes and Redis on the worker (`apps/worker/src/redis.ts`). The API has no Redis client, so it does not check Redis; add the check when the API starts using Redis. The worker's connection is created with `maxRetriesPerRequest: null`, which BullMQ requires, so the queue code can reuse it. Neither process handles `SIGTERM` yet, so `close()` on the database and Redis connections runs only when the Fastify server is closed (by tests); add signal handling with the BullMQ worker.
- Authentication lives in `apps/api/src/auth/`. Routes depend on the `AuthPort` interface, and `better-auth.ts` is the only file that imports Better Auth. `AUTH_BASE_URL` is the API's public URL (where `/api/auth/*` is served and links point); `WEB_BASE_URL` is the web origin allowed to call it and the redirect target.
- Better Auth skips its callback-URL and origin checks when it detects a test environment. `better-auth.ts` pins `disableOriginCheck: false` so the integration tests exercise the production protection; do not remove it.
- `better-auth.ts` is excluded from the unit-test coverage thresholds and is covered by `apps/api/src/auth/auth.integration.test.ts`. The CI smoke step also sends a real magic link and checks that Mailpit received it.
- Still open for the web sign-in work: CORS for the web origin calling the API (none is configured), the production session-cookie domain if the API and web run on different subdomains, an SMTP provider with credentials and TLS (only the local Mailpit settings exist), and the keyboard-accessible sign-in and onboarding pages required by RG-003. The web pages should show errors from the `code` and `fields[].code` values, not from `message`.
- The API and worker connect as the restricted `relaygrid_app` role; `pnpm db:migrate` (owner credentials) creates it and sets its password from `RUNTIME_ROLE_PASSWORD` ([ADR 0004](../adr/0004-use-postgresql-row-level-security-as-defense-in-depth.md)). Row-level security covers `organizations` and `memberships`; every query goes through `withContext(db, { userId, organizationId }, ...)` in `packages/db`. New tenant-owned tables need their own policies in their migration.
- The `relaygrid_app` role is cluster-wide, so its password is shared by every database on the server. Integration tests that call `setRuntimeRolePassword` must use `RUNTIME_ROLE_PASSWORD` (default `relaygrid_app`) or restore it afterwards; otherwise the API started later in CI, or the one running locally, fails to sign in and `/health/ready` answers `503`. Local checks on a trust-auth PostgreSQL cannot show this; use password authentication.
- Organization routes live in `apps/api/src/organizations/`. Everything under `/v1/orgs/:orgSlug` is registered in one scoped plugin whose hooks run `requireSession`, then `requireMember` (membership from the slug, `404` otherwise, never `403`), then `rejectClientOrganizationId` (`400` if `organization_id` or `organizationId` is in the query or body). Handlers read `getTenant(request)` only, and add `requireRole(...)` for role-limited actions. Add new tenant routes inside that plugin so they cannot skip a guard.
- Role rules so far: any active member may `GET /v1/orgs/:orgSlug`; only owners and operators may list members (`GET /v1/orgs/:orgSlug/members`). That is a conservative default chosen without a permission matrix; change the `requireRole` list in `routes.ts` if the product wants otherwise. Member listing exposes names and email addresses to those roles.
- Error responses use the standard body from [ADR 0007](../adr/0007-standard-api-error-body-and-cursor-pagination.md): `{ error: { code, message, correlationId, fields? } }`. Throw `ApiError` (see `apps/api/src/http/errors.ts`) instead of replying by hand; [`docs/API_CONVENTIONS.md`](../API_CONVENTIONS.md) is the route-writing guide.
- The outbox relay is not built: events accumulate in `outbox_events` and nothing consumes or deletes them yet. Its design (a narrow `relaygrid_relay` login role, `FOR UPDATE SKIP LOCKED` claiming, 14-day retention of delivered events, at-least-once delivery) is in [ADR 0008](../adr/0008-outbox-table-relay-access-and-retention.md).
- Integration tests get their database from `createTestDatabase()` in `@relaygrid/db/testing` (owner and runtime connections, `drop()` to clean up). Tenant tests use `createTenantWorld()` in `apps/api/src/testing/tenant-harness.ts`: real database, routes, and row-level security, with only sign-in faked. **Adding a tenant route:** register it inside the scoped plugin, then add it to `tenantRouteSpecs` in `apps/api/src/organizations/tenant-isolation.integration.test.ts` with the roles allowed to call it. The matrix then checks 401, 404 for non-members and removed members (identical to a missing slug), 403 per role, rejection of a client-sent organization id, a user with different roles in two organizations, and that no response contains another organization's data. A route with no declaration fails the first test. If a route needs another path parameter or fixture data, extend the harness first.
- Role coverage gap: every role has an allowed action, but owners and operators have no denied action yet because no route is limited to owners. Add one when the first owner-only feature lands.
- `pnpm typecheck` does not check `*.test.ts` files in `apps/api` (its tsconfig excludes them). A one-off check shows type errors in `src/auth/mailer.test.ts` (2) and `src/auth/plugin.test.ts` (4), where mocks are typed too loosely. Fix them, then include the tests in the type check.
- The agent sandbox has no Docker daemon, so local database checks ran on PostgreSQL 16 while CI runs 18, which is the reference. Assert behavior rather than version-specific SQLSTATEs: for example, a refused `ON DELETE RESTRICT` is `23001` on 18 and `23503` on 16.
- `packages/db` is outside the unit-test coverage thresholds. Its behavior is covered by `pnpm test:integration`; revisit if it gains pure logic worth measuring.
- Confirm the full gate and Compose stack on a permanent local Node 22 / pnpm 10 / Docker toolchain; CI is currently the only verified environment.
- Optional: replace `pnpm/action-setup` with its successor `pnpm/setup` when convenient.

## How changes ship

- **Branches and PRs:** one branch and one pull request per backlog step, named like `rg-003/db-foundation`. Open a draft PR on the first push so CI runs early. The owner squash-merges after CI is green.
- **Docs in the same PR:** update the backlog **Status** line, the README "What works today" list, and "Current status" above whenever a step starts or finishes.
- **Agents without push access** deliver work as `git format-patch` files that the owner applies with `git am`, then pushes. Do not push or merge unless the owner asks.
- **Authorship:** the owner is the primary author of every commit. Claude is only a secondary author through a `Co-Authored-By:` trailer.
- **Dependabot** opens weekly update PRs (npm, GitHub Actions, Compose images). It ignores `@types/node` major bumps and PostgreSQL major bumps on purpose. Merge its PRs one at a time after green CI. `@dependabot rebase` is unreliable; use GitHub's **Update branch** button instead.

## Environment notes

- Agent sandboxes may not run a Docker daemon. CI is the reference for Compose and health checks; say so rather than skipping them silently.
- PostgreSQL 18 images keep data under `/var/lib/postgresql/18/docker`, so Compose mounts the parent directory with the volume `postgres-18-data`. After pulling changes that touch the database image, run `pnpm services:down` before `pnpm services:up`.

## Required local environment

- Node.js 22 or later
- Corepack with pnpm 10 or later
- Docker Desktop or Docker Engine with the Compose v2 plugin

The workspace and CI commands assume all three are available. CI is the reference environment; install the same versions locally before relying on local validation.

## Product

Relaygrid helps cross-functional teams manage deadline-driven initiatives through dependencies, readiness checks, decisions, and visible delivery risk.

The core records are initiatives, workstreams, checkpoints, dependency edges, readiness checks, decision records, risk signals, activity events, and notifications. The product centers on a delivery map and readiness review, then guides each contributor to the next useful action.

## Architecture to preserve

- pnpm/Turborepo monorepo: Next.js web app, Fastify API, and BullMQ worker.
- Shared packages: `domain`, `db`, `contracts`, `design-system`, `config`, and `observability`.
- PostgreSQL is the source of truth; Redis supports queues and cache.
- API resources are versioned REST with Zod validation and OpenAPI contracts.
- Every tenant-owned record has an `organization_id`; authorization is organization-scoped RBAC.
- Business mutations persist their outbox event in the same transaction. Workers deliver notifications and SSE updates.
- Domain rules stay framework-independent: `route → schema/auth → use case → repository/transaction → domain event → outbox`.

Draft design notes for RG-003 onward: [`docs/DATA_MODEL.md`](../DATA_MODEL.md) and [`docs/TENANT_ISOLATION.md`](../TENANT_ISOLATION.md).

## Invariants

- Dependency edges are directed, unique, non-self-referential, and acyclic.
- Activity events are append-only; risk and readiness summaries are reproducible from authoritative records.
- Use explicit commands for state transitions with meaningful invariants or events.
- Keep tenant scoping explicit at every data-access boundary.

## Development sequence

1. **Quality gate:** unit tests, coverage thresholds, Docker Compose validation, and API/worker health smoke checks in CI.
2. **RG-003/004:** authentication, tenant isolation, database conventions, API contracts, and transactional outbox.
3. **RG-005–007:** initiatives, checkpoints, dependencies, readiness, decisions, and deterministic risk signals.
4. **RG-008–010:** delivery map, personal queue, notifications, attachments, and release safeguards.

## Baseline commands

Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:coverage`, and `pnpm build` before treating a TypeScript change as complete. CI must run the same checks plus Docker Compose and process-health smoke checks. Root `AGENTS.md` directs new coding agents here and to the implementation backlog; update this handoff whenever the active milestone, architecture, quality gate, delivery sequence, or workflow changes.
