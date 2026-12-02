# Relaygrid — Working Context

Keep this handoff short. Record only the product boundaries, implementation state, and decisions that affect current development. The project plan and backlog hold the full rationale and future scope.

## Start here (new agent)

- **Goal:** build Relaygrid, a multi-tenant delivery-operations platform (see [Product](#product)). The owner is building it incrementally, one small backlog step at a time, and wants a working, CI-green `main` after every step.
- **State:** the developer foundation (Milestone 0) is finished and all dependencies were refreshed on 2026-12-02. No product workflow exists yet.
- **Next task:** RG-003 (authentication and organization membership), step 1: database foundation. The step-by-step plan is in [`docs/IMPLEMENTATION_BACKLOG.md`](../IMPLEMENTATION_BACKLOG.md#rg-003-implement-authentication-and-organization-membership).
- **Settled for RG-003:** row-level security ([ADR 0004](../adr/0004-use-postgresql-row-level-security-as-defense-in-depth.md)), active organization from the URL path ([ADR 0005](../adr/0005-select-active-organization-from-url-path.md)), and hard delete with deactivated memberships ([ADR 0006](../adr/0006-hard-delete-delivery-records.md)). Remaining open questions live in [`docs/DATA_MODEL.md`](../DATA_MODEL.md).
- **How work ships:** see [How changes ship](#how-changes-ship).

## Current status

- **Active milestone:** Milestone 1 (identity and tenant safety). Next slice: RG-003.
- **Done:** RG-001 (monorepo, tooling, CI) and RG-002 (local Docker services, typed configuration, structured logging, API/worker health endpoints).
- **Validated in GitHub Actions:** frozen install, format, lint, type check, unit tests, coverage thresholds, build, Compose startup (PostgreSQL, Redis, Mailpit, RustFS), and API/worker health probes. Merge only after these checks pass.
- **Dependencies:** current as of the December 2026 Dependabot sweep (for example TypeScript 6, ESLint 10, Zod 4, Pino 10); exact versions live in `package.json` and `pnpm-lock.yaml`. `@types/node` stays on the Node 22 major to match the runtime.
- **Local services:** `pnpm services:up` waits up to 60 seconds for PostgreSQL and Redis health checks. PostgreSQL is 18 (see ADR 0003) and Redis is 8.
- **Storage image:** RustFS 1.0.7 provides local S3-compatible storage; endpoint, credentials, and ports are unchanged (see ADR 0002).
- **Not implemented yet:** any product workflow. `domain`, `db`, `contracts`, `design-system`, and `web` are placeholders.

### Open follow-ups

- `/health/ready` is static on both processes; make it check PostgreSQL and Redis once RG-003 step 1 wires the database in.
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
