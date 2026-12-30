# Relaygrid — Working Context

Keep this handoff short. Record only the product boundaries, implementation state, and decisions that affect current development. The project plan and backlog hold the full rationale and future scope.

## At a glance

**The reading order lives in one place: [`AGENTS.md`](../../AGENTS.md), "Read first".** Follow it, and do not read this file or [`docs/IMPLEMENTATION_BACKLOG.md`](../IMPLEMENTATION_BACKLOG.md) whole: open them only for the part you are changing. The rationale is in [`PROJECT_PLAN.md`](../PROJECT_PLAN.md), decisions are in [`adr/`](../adr/README.md) and [`DECISIONS.md`](../DECISIONS.md), and data-model questions are in [`DATA_MODEL.md`](../DATA_MODEL.md).

- **Goal:** build Relaygrid, a multi-tenant delivery-operations platform (see [Product](#product)). The owner builds it one backlog step at a time and wants a CI-green `main` after every step.

### Repository map

- `apps/api`: the Fastify API. `src/server.ts` assembles it, `src/auth/` holds Better Auth, `src/organizations/` the tenant guards, and `src/testing/` the tenant test harness.
- `apps/worker`: the outbox relay (`src/relay.ts`: notifications and email) and the upload scan loop (`src/scan.ts`).
- `apps/web`: the Next.js web app; pages under `src/app/`, the browser flow test under `e2e/`.
- `packages/db` (schema, migrations in `drizzle/`, repositories, `withContext`, `withOutbox`), `packages/contracts` (zod shapes and the generated OpenAPI document), `packages/domain` (pure rules), `packages/config`, `packages/observability`, and `packages/design-system`.
- `infra/docker-compose.yml`, `.github/workflows/ci.yml`, and `.agents/skills/` (see "Skills" in `AGENTS.md`).

## Current status

RG-001 to RG-009 are done and RG-010 is in progress; [`NEXT_TASK.md`](NEXT_TASK.md) says what is next. The backlog has the detail of each item, and the root [`README.md`](../../README.md) what works today.

### Conventions the code relies on

The rules that bind every task are in [`AGENTS.md`](../../AGENTS.md) ("Invariants (never break)"), and the route guide is [`API_CONVENTIONS.md`](../API_CONVENTIONS.md). Below is what can be broken without noticing, or costs a round trip to find again. How each feature works is in its code and comments.

API and data:

- Register a tenant route inside the scoped plugin of `registerOrganizationRoutes` (`apps/api/src/organizations/routes.ts`), so that it cannot skip a guard.
- A route that returns an owner or assignee masks it with `apps/api/src/organizations/privacy.ts`, after the page is built. A filter must not reveal what the mask hides.
- The server makes every id. Tenant request bodies are zod strict objects, so a client-sent id is a `400`. Validate every value before it reaches SQL: a bad id or cursor, or a NUL in text, is a `400` or `404`, never a `500`.
- A change locks its row, writes nothing when nothing changes, and writes its activity event in the same transaction as its outbox event. Payloads hold no personal data.
- A new kind of event notifies nobody until a rule in `packages/domain/src/notifications.ts` names it.
- Invitations ([ADR 0012](../adr/0012-invitations-by-email.md)): store only a token's hash. The email log is reached only through its two database functions.
- Take `lockMembership` first in a transaction (`packages/db/src/repositories/active-membership.ts`): exclusive to change who is a member or their role, shared to name a member as owner or assignee or to open finished work again. A new kind of record that names a member also goes into `unfinished-work.ts`.
- Never sign a `PUT` for a confirmed file, and list and serve only files with `uploaded_at` set.
- The delivery map is one read, not pages. At 500 checkpoints, 950 dependencies, and 1,000 checks its API answered in about 80 ms (measured 2026-12-25). Measure again before adding to it.

Web:

- A `POST` or `DELETE` with no body sends no `content-type`: Fastify answers `400` to an empty body that claims to be JSON.
- The Content-Security-Policy refuses `style` attributes, so style by class. `VisuallyHidden` sets one; give it a class before its first use.
- A signed-in page and the layout above it both call `requireUser()`, because a layout does not run again between its pages. A retry on an error page calls `router.refresh()` and `reset()`.
- Keep logic out of `layout.tsx` and `page.tsx`: unit coverage skips them.
- **Browser flow test:** `apps/web/e2e/*.e2e.ts` drive a stack that is already running, by keyboard only, with an axe scan in light and dark, in Chromium. A new page or flow adds its steps there.

### Open follow-ups

Known limits. Fix one when a step touches it, or when the owner asks.

Logs:

- Fastify's two "Reply was already sent" warnings, which only a bug produces, still name the path.
- When the web app cannot reach the API, Next.js's "Failed to proxy" line names the path, without the query.
- The log cleaner (`packages/observability`) takes query strings out of top-level text fields only: a nested object or array is written as it is.
- Logging an error whose `message` is not text (a symbol, or an object with no prototype) makes the log call throw.
- Errors other than database, mail, and syntax errors are logged with their own message, and `next dev` prints page addresses as they are, except those with a token, which only its `.next/dev/trace` file keeps.

Security and data:

- The `memberships` `UPDATE` policy (migration 0003) checks only the organization, so SQL run in an organization's context can change `user_id`, `role`, and `removed_at`. The API never does. Harden it before treating a membership row as proof of identity, as the `activity_events` actor policy does.
- The API sends no `X-Content-Type-Options: nosniff`, and responses the web app forwards get none of its security headers.
- An organization's name, which its creator chooses, is shown in the invitation email, so it can carry text or a link to a stranger, within the email limits.
- A check's notes are read by everyone who can see the check, so nothing keeps names or other personal details out of them.

Behavior:

- The web app cannot switch between organizations ([`NEXT_TASK.md`](NEXT_TASK.md), step 1).
- A removed member's open page clears within seconds; a download address they already hold works up to 5 minutes.
- A write already on its way when its author's role changes still finishes, because the role is checked when the request arrives. A removed author's write that names a member or reopens work is refused.
- Finished work stays linked to someone who was removed, but screens say "Former member" (review history still names them). The API gives no former member's name ([`NEXT_TASK.md`](NEXT_TASK.md), "Waiting for the owner").
- While someone is removed, writes in that organization wait, each holding one of the 10 database connections, so a very large removal delays other organizations too (about 1 s for 8,000 unfinished checkpoints).
- If saving an invitation fails after its email has gone, the link in it says the invitation is no longer valid. Several sent at once at the 50 limit can do this.
- Completing a checkpoint is not refused while one it depends on is unfinished; the summary only warns.
- Initiatives, workstreams, and checkpoints cannot be deleted. A delete of an initiative must lock it before removing its workstreams, or a workstream created at the same moment fails on the foreign key (`500`).
- Deleting a check removes its review history page; the entries stay in the activity log.
- A check is marked passed or failed on its own page only.
- `fetchMembers` (`apps/web/src/members.ts`) reads at most 1,000 members.
- A visitor who has an organization cannot create another in the web app. The API can, and the slug `new` is reserved for `/orgs/new`.
- An error in the root layout shows unstyled: Next.js's `global-error` page writes inline styles, which the Content-Security-Policy refuses.
- `/health/ready` does not check object storage.

Tooling:

- `pnpm typecheck` skips `*.test.ts` in `apps/api`. Type-checking them shows errors in several files, mostly loosely typed mocks.
- `setEdge` in `apps/api/src/organizations/tenant-isolation.integration.test.ts` does not check the answer to its `DELETE`.
- The OpenAPI document says every member may read `GET /activity` (only owners and operators may), and its `servers` entry names the API's own port, not the web origin.

### Never verified

Nothing has been deployed ([`OPERATIONS.md`](../OPERATIONS.md) says what that leaves open). Also never tried:

- TLS, HTTP/2, or a real front proxy or CDN in front of the apps.
- A managed database: its owner role's rights and point-in-time recovery.
- Object versioning, and the bucket rule that expires unconfirmed uploads after a day (`pnpm storage:setup` sets it; nobody has watched it work).
- More than one API or worker process, rolling an older release back onto a newer schema, and that restarting the worker before the API loses no event.
- A real virus scanner in CI, which runs a stand-in; and arm64, for which the pinned ClamAV tag has no image.
- Node 22 on the owner's machine (it has Node 26; CI runs 22).
- A screen reader, and pages at 200% zoom.
- The sandbox path of the `real-run` skill under the current rules: the owner's machine refuses to run `.agents/skills/verification/real-run/scripts/services.sh`.

## Dependency updates

- **Dependabot** opens weekly update PRs (npm, GitHub Actions, Compose images). It ignores `@types/node` major bumps and PostgreSQL major bumps on purpose. Merge its PRs one at a time after green CI. `@dependabot rebase` is unreliable; use GitHub's **Update branch** button instead.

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
