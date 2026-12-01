# Relaygrid — Working Context

Keep this handoff short. Record only the product boundaries, implementation state, and decisions that affect current development. The project plan and backlog hold the full rationale and future scope.

## Current status

- **Active milestone:** Milestone 1 (identity and tenant safety). Next slice: RG-003.
- **Done:** RG-001 (monorepo, tooling, CI) and RG-002 (local Docker services, typed configuration, structured logging, API/worker health endpoints).
- **Validated in GitHub Actions:** frozen install, format, lint, type check, unit tests, coverage thresholds, build, Compose startup (PostgreSQL, Redis, Mailpit, RustFS), and API/worker health probes. Merge only after these checks pass.
- **Local services:** `pnpm services:up` waits up to 60 seconds for PostgreSQL and Redis health checks.
- **Storage image:** RustFS 1.0.7 replaced the unavailable MinIO image for local S3-compatible storage; endpoint, credentials, and ports are unchanged (see ADR 0002).
- **Not implemented yet:** any product workflow. `domain`, `db`, `contracts`, `design-system`, and `web` are placeholders.

### Open follow-ups

- `/health/ready` is static on both processes; make it check PostgreSQL and Redis once RG-003/RG-004 wire them in.
- Confirm the full gate and Compose stack on a permanent local Node 22 / pnpm 10 / Docker toolchain (CI is currently the only verified environment).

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

Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:coverage`, and `pnpm build` before treating a TypeScript change as complete. CI must run the same checks plus Docker Compose and process-health smoke checks. Root `AGENTS.md` directs new coding agents here and to the implementation backlog; update this handoff only when the active milestone, architecture, quality gate, or delivery sequence changes.
