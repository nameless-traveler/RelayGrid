# Relaygrid

> **Early development — developer foundation complete, product features next**

Relaygrid is a delivery-operations platform for teams coordinating deadline-driven initiatives. It helps teams map dependencies, readiness gates, decisions, and delivery risk across product launches, client onboarding, campaigns, and cross-functional releases.

Unlike a conventional task board, Relaygrid is designed around the operational questions that matter before a deadline: **What is blocked? What decision is missing? Which milestone is at risk? What should each person do next?**

## Status

The core delivery loop works: initiatives, checkpoints and dependencies, readiness and decisions, the delivery map, notifications, and attachments (RG-001 to RG-009 are done). RG-010, attachments and production safeguards, is in progress. See [`docs/IMPLEMENTATION_BACKLOG.md`](docs/IMPLEMENTATION_BACKLOG.md) for the ordered plan.

### What works today

- pnpm/Turborepo workspace with `web`, `api`, and `worker` apps and six shared packages
- Typed, fail-fast environment validation for each process
- Local PostgreSQL, Redis, Mailpit, and RustFS via Docker Compose
- API and worker health endpoints with structured logs and correlation IDs; `/health/ready` checks PostgreSQL (and Redis on the worker) and answers `503` while a dependency is unreachable
- Drizzle schema and migrations for users, organizations, and memberships, with `pnpm db:migrate` and database integration tests
- Magic-link sign-in on the API (Better Auth): five-minute single-use links emailed through Mailpit locally (or an SMTP provider with a login, over TLS), a per-client limit on requests in production, sessions, and a session guard on `GET /v1/me`
- Organizations on the API: `GET`/`POST /v1/orgs` to list and create (the creator becomes the owner), and `/v1/orgs/:orgSlug` routes that resolve the caller's membership from the slug (`404` for anyone who is not a member), with owner, operator, contributor, and viewer role checks
- Initiatives on the API: `POST /v1/orgs/:orgSlug/initiatives` creates one (owners and operators; a name, and optionally a status, start and due dates, and an owner who is an active member) and `GET` lists them for every member, by name, in cursor pages. `GET` and `PATCH /v1/orgs/:orgSlug/initiatives/:initiativeId` read one (every member) and change it (owners and operators; send only the fields to change, `null` clears a date or the owner). Each creation or change also records an activity event for the caller and an outbox event in the same transaction. `GET /v1/orgs/:orgSlug/activity` lists what members did, newest first, in cursor pages, for owners and operators only, and can be filtered by `subjectType` and `subjectId`. Each event also carries what its record or member is called today, and in the web app owners and operators read the feed as sentences on `/orgs/{slug}/activity`. Contributors and viewers can read initiatives but do not see who owns another member's initiative, and cannot read the feed. `POST` and `GET /v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams` create (owners and operators; a name and optionally an owner who is an active member) and list the workstreams of an initiative for every member, by name, in cursor pages; as with initiatives, a contributor or viewer sees an owner only on a workstream they own. `GET` and `PATCH` of one workstream (`.../workstreams/:workstreamId`) read it (every member) and change its name or owner (owners and operators), recording each change like an initiative's. `POST` and `GET /v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams/:workstreamId/checkpoints` create (owners and operators; a title, and optionally a due date and assignees who are active members) and list the checkpoints of a workstream for every member, by due date, in cursor pages. `GET` and `PATCH /v1/orgs/:orgSlug/checkpoints/:checkpointId` read one (every member) and change its title, due date, or assignees (owners and operators), and `POST .../checkpoints/:checkpointId/start`, `complete`, `reopen`, and `cancel` change its status (owners and operators; a command that does not apply is a `409`). `POST /v1/orgs/:orgSlug/dependencies` makes one checkpoint block another, also across initiatives (owners and operators; a self, duplicate, or cycle-closing edge is refused), `DELETE /v1/orgs/:orgSlug/dependencies/:dependencyId` removes it, and `GET /v1/orgs/:orgSlug/checkpoints/:checkpointId/dependencies` lists what blocks a checkpoint and what it blocks, for every member. In the web app a workstream's page lists its checkpoints, and each checkpoint has a page with what blocks it and what it blocks; owners and operators create and change checkpoints there and start, complete, reopen, and cancel them. Owners and operators add and remove dependencies on that page too, picking the other checkpoint by initiative and workstream. Every change records an activity event for the caller and an outbox event in the same transaction; a contributor or viewer sees an assignee only when it is themselves. The initiative list page (`/orgs/{slug}/initiatives`), the create form (`/orgs/{slug}/initiatives/new`, for owners and operators), and the initiative page (`/orgs/{slug}/initiatives/{initiativeId}`: its facts for every member, and for owners and operators a form to change it and choose its owner) are built. The initiative page lists its workstreams (25 to a page); they are added on `/orgs/{slug}/initiatives/{initiativeId}/workstreams/new`, and changed on a page of their own (owners and operators; everyone else reads). Owners and operators see every owner's name on the list; contributors and viewers see only "Owned by you".
- Operating notes in [`docs/OPERATIONS.md`](docs/OPERATIONS.md): deploy, roll back, migrate, back up, restore, and handle an incident, with the gaps to close before a first deployment
- Invitations: owners and operators invite by email with a role (operators only contributors and viewers) and withdraw what waits, on `/orgs/{slug}/members`; the link works once, for that address, for 7 days, and the invitee signs in and accepts ([ADR 0012](docs/adr/0012-invitations-by-email.md)).
- Two people editing the same record: a save that would overwrite a value someone else has changed is refused and shows theirs, with "Save mine" or "Use theirs"; assignee ticks combine; deleting a check or a decision someone else has changed since you opened it warns first
- Members: owners change any role and remove anyone; operators switch and remove contributors and viewers; anyone can leave; an organization keeps an owner. A removed member loses access at once, is taken off their unfinished work, and stays named on finished work and in history; owners and operators see that name, marked as former
- Attachments, on the API and on the checkpoint page: a file up to 10 MB goes from the browser straight to object storage through a signed address, is confirmed, and is then listed and downloaded from `.../checkpoints/:checkpointId/attachments`. Run `pnpm storage:setup` once to make the bucket. With a virus scanner (ClamAV, required in production), the worker checks a file first: until it passes, only its uploader sees it, as being checked
- Tenant isolation in the database: the API and worker connect as a restricted runtime role, and row-level security on every tenant-owned table (`organizations`, `memberships`, `outbox_events`, the RG-005 tables `initiatives`, `workstreams`, and `activity_events`, and the RG-006 tables `checkpoints`, `checkpoint_assignees`, and `dependency_edges`) fails closed when no context is set. The RG-007 tables `readiness_checks` and `decision_records` have the same protection.
- Readiness checks and decisions on the API: `GET`/`POST /v1/orgs/:orgSlug/checkpoints/:checkpointId/readiness-checks` and `.../initiatives/:initiativeId/decisions`; `GET`, `PATCH`, and `DELETE` of one; and the `pass`, `fail`, `reset` and `decide`, `cancel`, `reopen` commands. Owners and operators write, and a contributor may `pass` or `fail` a check they own; every member reads, but contributors and viewers see an owner only when it is themselves. Every change writes an activity event and an outbox event. `pass` and `fail` require `testedVersion`, take an optional `testedNote`, and are recorded every time, repeats included. `GET .../readiness-checks/:checkId/reviews` lists who passed, failed, or reset a check; owners and operators see every reviewer, others only themselves
- Readiness in the web app: a checkpoint's and an initiative's page show the level, the counts, and each reason with a link to its record. A checkpoint with some checks passed and others pending reads "Partially tested". A result records the version or commit tested and can add a note on the stage of development; a check reads "Passed on version X", and keeps that through a reset. Checks are listed on the checkpoint page and decisions on the initiative page, each with a page of its own; owners and operators add, change, delete, and mark them there, and a contributor marks a check they own. A check's page has its review history
- Readiness summaries on the API: `GET /v1/orgs/:orgSlug/checkpoints/:checkpointId/readiness` and `.../initiatives/:initiativeId/readiness` answer `blocked`, `at_risk`, `on_track`, or `closed` with the records behind it. A failed check or an unfinished dependency blocks. A cancelled dependency, a passed due date (checkpoint, open decision, or initiative), and a check still pending within 7 days of the due date put at risk. Worked out on each request from fixed rules (`packages/domain`), with dates compared in UTC; nothing is stored or predicted
- Delivery map on the API: `GET /v1/orgs/:orgSlug/initiatives/:initiativeId/map` answers an initiative's checkpoints with their dates, readiness level, check counts, assignees (masked as elsewhere), and what each depends on, in one read. It lists at most 500 checkpoints, the most severe first, and 50 blockers of each, and counts what it left out
- Next actions on the API: `GET /v1/orgs/:orgSlug/next-actions` answers the caller's own open work (assigned checkpoints, owned checks that have not passed, owned open decisions), most pressing first, each with why it is there
- Your next actions in the web app: each organization links to the signed-in member's queue, grouped as needs attention, due soon, ready, and waiting, with links to each record and to what holds it back
- Delivery map in the web app: each initiative links to its map, a list of the checkpoints (most severe first) with their dates, checks, assignees as the visitor may see them, and links to what they depend on. It filters by workstream, assignee, status, and readiness, and the filters are kept in the address. The same checkpoints can be seen as a dependency diagram or a timeline by due date, each mark linking to its checkpoint. Each view shows the 100 most severe first and adds 100 more on request
- In-app notifications, recorded by the worker from the outbox and read on `/orgs/{slug}/notifications` (`GET /v1/orgs/:orgSlug/notifications`, mark one or all as read, and `GET`/`PATCH .../notification-preferences`, all for the caller only): a member is told when a checkpoint assigned to them changes, when a readiness check or decision they own changes, and when something their checkpoint was waiting on is finished, never about their own actions. They are also told, in the app only, when work is taken from them: they are taken off a checkpoint, a check or decision is no longer theirs, or something they were waiting on is cancelled. Each kind follows one of three settings that can be turned off, which applies to what the worker sends from then on. A member can also have the first three emailed (off until they turn it on): the worker sends each once, in plain text and HTML, and retries for a day while the mail server is down. An open page of an organization reloads its data within a few seconds of a change (`GET /v1/orgs/:orgSlug/changes`, server-sent events that carry only an opaque version)
- A shared cross-tenant test harness: every `/v1/orgs/:orgSlug` route is checked against a real database for non-members, removed members, each role, and a client-sent organization id
- Shared API contracts: `@relaygrid/contracts` holds the zod schemas for the error body, pagination, organizations, initiatives, and the signed-in user; the API uses them, an integration test checks real responses against them, and the OpenAPI 3.1 document for `/v1` is generated from them into [`packages/contracts/openapi/v1.json`](packages/contracts/openapi/v1.json) (`pnpm openapi:generate`; CI fails when it is stale)
- A Next.js (App Router) shell in `apps/web`: a placeholder home page and `/health/live` and `/health/ready`. It forwards `/api/auth/*` and `/v1/*` to the API, so the browser uses one origin ([ADR 0009](docs/adr/0009-serve-web-and-api-from-one-origin.md)), and adds baseline security headers; it needs `API_INTERNAL_URL` to build and to start. `packages/design-system` has the neutral design tokens (light and dark) and a few keyboard-friendly primitives on Radix (`Button`, `Link`, `TextField`, `FormError`, `VisuallyHidden`); the sign-in page (`/sign-in`) uses them. It asks the API for an emailed link; a signed-in visitor with one organization lands in it (`/orgs/{slug}`), with sign-out; one with several chooses from the list on `/orgs`, and an organization's page links back to it; a visitor with none can create one on `/orgs` (a name and a slug that follows it, with the API's field errors) and is taken to it
- CI: format, lint, type check, unit tests, coverage thresholds, build, Compose startup, migrations, integration tests, process-health smoke checks for the API, worker, and web app, and Playwright browser journeys, by keyboard with axe scans: signing up and creating an organization; initiatives, workstreams, checkpoints, and dependencies; readiness checks, decisions, and risk; the map and next actions; notifications and email reminders; scanned file uploads; and a team whose contributor and viewer are invited by email

## Planned features

### MVP

- Multi-tenant organizations, invitations, roles, and passwordless sign-in
- Initiatives, workstreams, checkpoints, ownership, and dates
- Directed dependency map with cycle prevention and timeline view
- Readiness checks, decision records, delivery-risk signals, and activity feed
- Personal next-action queue, search, filtering, notifications, and attachments
- Accessible responsive interface, Docker local environment, automated tests, and CI

### Later releases

- Saved views, templates, capacity signals, imports/exports, and integration links
- Threaded checkpoint discussion, mentions, digest preferences, and live updates
- Billing, SSO/SCIM, audit exports, webhooks, and administration tools
- Explainable AI delivery summaries and dependency impact simulation

## Planned tech stack

| Layer         | Technology                                                                        |
| ------------- | --------------------------------------------------------------------------------- |
| Web           | Next.js (App Router), TypeScript, Tailwind CSS, Radix UI, TanStack Query, Zustand |
| Visualization | React Flow, Visx, Motion for React                                                |
| API           | Fastify, REST, OpenAPI 3.1, Zod                                                   |
| Identity      | Better Auth, magic links, WebAuthn passkeys, tenant-scoped RBAC                   |
| Data          | PostgreSQL, Drizzle ORM, Redis, BullMQ                                            |
| Storage       | S3-compatible object storage with presigned uploads                               |
| Quality       | Vitest, Playwright, Docker Compose, GitHub Actions                                |
| Operations    | Vercel, Fly.io/Railway, Neon, Sentry, OpenTelemetry, Pino                         |

## Project structure

The repository is a pnpm/Turborepo monorepo: `apps/` (`web`, `api`, `worker`), `packages/` (`contracts`, `db`, `design-system`, `domain`, `config`, `observability`), `infra/`, and `docs/`. The full architecture, data model, and rationale are in [`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md) and [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md).

## Roadmap

1. **Foundation:** workspace, shared contracts, local services, auth, database migrations, and CI.
2. **Core delivery loop:** initiatives, checkpoints, dependencies, readiness, and delivery-map UI.
3. **Collaboration:** notifications, attachments, saved views, templates, and integrations.
4. **SaaS operations:** billing, administration, enterprise access controls, analytics, and webhooks.

## Installation

### Prerequisites

- Node.js 22.15 or later (the repository's expected major version is in `.node-version`)
- Corepack with pnpm 10 or later (Node.js 25 and later no longer include Corepack: `npm install -g corepack`)
- Docker Desktop or Docker Engine with the Compose v2 plugin

Verify the local toolchain before installing dependencies:

```bash
node --version
pnpm --version
docker compose version
```

### Bootstrap

```bash
corepack enable
corepack prepare pnpm@10.0.0 --activate
pnpm install
```

### Local services

Start PostgreSQL, Redis, Mailpit, and RustFS with Docker Desktop running:

```bash
pnpm services:up
```

The services listen on `127.0.0.1` only. The command waits for PostgreSQL and Redis health checks before returning. The local endpoints are PostgreSQL on `5432`, Redis on `6379`, Mailpit SMTP on `1025` and web UI on `8025`, and RustFS's S3 API and console on `9000` and `9001`. Stop the services with `pnpm services:down`; inspect their logs with `pnpm services:logs`.

### Database migrations

With the services running, apply the migrations to the local database:

```bash
pnpm db:migrate
```

The command builds `@relaygrid/db` and runs the generated SQL in `packages/db/drizzle` as the owner role, using `DATABASE_URL` from the environment or from an optional `packages/db/.env` (copy `packages/db/.env.example`). It is safe to repeat. The migrations create a restricted `relaygrid_app` role, which the API and worker connect as (their `DATABASE_URL`), so row-level security applies to them; `RUNTIME_ROLE_PASSWORD` in `packages/db/.env` sets that role's password and must match the one in `apps/*/.env`. They also create `relaygrid_relay`, which only the worker's outbox relay uses (`RELAY_DATABASE_URL` in `apps/worker/.env`); `RELAY_ROLE_PASSWORD` in `packages/db/.env` sets its password. A `.env` made before the relay existed needs both lines copied from the matching `.env.example`, then `pnpm db:migrate`; the worker does not start without `RELAY_DATABASE_URL`. The same goes for `apps/worker/.env` made before email reminders: copy `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM`, and `WEB_BASE_URL` from its `.env.example`, or the worker does not start. If you created `apps/api/.env` or `apps/worker/.env` earlier, change their `DATABASE_URL` to the `relaygrid_app` value in the matching `.env.example` and re-run `pnpm db:migrate`. After changing `packages/db/src/schema.ts`, run `pnpm db:generate` and commit the new migration files. Run the integration tests with `pnpm test:integration`; the database tests create and drop a throwaway database on the same server, and the worker's Redis tests use `REDIS_URL` (default `redis://localhost:6379`).

Error reports (`SENTRY_DSN`, all three apps) and traces (`OTEL_EXPORTER_OTLP_ENDPOINT`, API and worker) are optional and off by default; see each app's `.env.example`.

Then run `pnpm storage:setup` once, with `apps/api/.env` in place: it creates the attachment bucket in the local object storage, the rule that expires abandoned uploads, and the rule that lets pages of `WEB_BASE_URL` upload to it (run it again after changing that, or if the bucket is older than the upload screen). The web app needs `STORAGE_ORIGIN` in `apps/web/.env` (see its `.env.example`), or the browser blocks uploads.

Uploads are not scanned for viruses unless you run the scanner (ClamAV, which uses about 1.5 GB of memory) and the worker, and set `CLAMAV_ADDRESS=localhost:3310` in both `apps/api/.env` and `apps/worker/.env`. The worker's file also needs the `S3_*` lines from its `.env.example`:

```bash
docker compose --file infra/docker-compose.yml --profile scanning up --detach --wait --wait-timeout 600 clamav
```

`pnpm services:down` stops it with the rest. With `NODE_ENV=production` the API does not start without the address.

### Signing in locally

With the services running, `pnpm db:migrate` applied, and the API and the web app built and started as described under "Process configuration and health checks" below, open `http://localhost:3000/sign-in`, enter your email, and follow the link in the message at Mailpit (`http://localhost:8025`). It signs you in and lands you in your organization (or lists them when you have several), or shows the form to create one. Opening `http://localhost:3000/v1/me` in the same browser shows your user while signed in, and answers `401` otherwise. You can also ask for the link without a browser:

```bash
curl -X POST http://localhost:3000/api/auth/sign-in/magic-link \
  -H 'content-type: application/json' -H 'origin: http://localhost:3000' \
  -d '{"email":"you@example.com","callbackURL":"http://localhost:3000/"}'
```

### Process configuration and health checks

Copy each process's example configuration before starting it:

```bash
cp apps/api/.env.example apps/api/.env
cp apps/worker/.env.example apps/worker/.env
cp apps/web/.env.example apps/web/.env
```

Build and start the API, worker, and web app in separate terminals:

```bash
pnpm --filter @relaygrid/api build
pnpm --filter @relaygrid/api start

pnpm --filter @relaygrid/worker build
pnpm --filter @relaygrid/worker start

pnpm --filter @relaygrid/web build
pnpm --filter @relaygrid/web start
```

For development with reloading, run `pnpm --filter @relaygrid/web dev` instead of the web build and start.

The web build reads `API_INTERNAL_URL` (the API's address, server-only) and bakes it into the rewrites to `/api/auth/*` and `/v1/*`, so set it, in `apps/web/.env` or the environment, when you build; both work for `pnpm build` at the repository root too. The build fails with a message naming it when it is missing or malformed (a clean checkout has no `.env`, so copy `apps/web/.env.example` or run `API_INTERNAL_URL=http://localhost:4000 pnpm build`), and a different value at start-up does not change where requests go.

The API exposes `GET /health/live` and `GET /health/ready` on port `4000`; the worker exposes the same endpoints on port `4001`. `ready` returns `503` with no details while PostgreSQL is unreachable (or, on the worker, Redis), and `live` is unaffected. Both validate their required configuration before listening and log request or event correlation IDs as `correlationId`. The web app serves the same two paths on port `3000`; each answers `200` with `{ "service": "web", "status": "ok" }` and the app refuses to start when `API_INTERNAL_URL` is missing or malformed.

Run the workspace checks with:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm build
pnpm openapi:check
```

The browser flow test needs the running stack (`pnpm services:up`, migrations, then the API, worker, and web app started as CI does) and a Chromium: run `pnpm --filter @relaygrid/web exec playwright install chromium` once, then `pnpm test:e2e`. If the API has a scanner, give the test the same `CLAMAV_ADDRESS` in the environment; CI uses a stand-in (`node apps/worker/dist/testing/fake-clamd.js`).

Copy the relevant application `.env.example` file before adding configuration. The example values are local-development placeholders only; do not commit populated `.env` files.

## Design commitments

- Tenant-safe, secure-by-default workflows
- Modular boundaries and framework-independent business rules
- WCAG 2.2 AA-minded accessibility and keyboard-operable interactions
- Responsive layouts, progressive loading, and measurable performance budgets
- Automated testing, structured logging, tracing, and repeatable deployments

## Future improvements

- Explainable delivery-risk forecasting
- Dependency impact simulations and milestone snapshots
- Native calendar and developer-tool integrations
- Offline-capable mobile review mode

## License

This project is licensed under the [MIT License](LICENSE).
