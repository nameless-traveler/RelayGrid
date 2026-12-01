# Relaygrid — Working Context

Keep this handoff short. Record only the product boundaries, implementation state, and decisions that affect current development. The project plan and backlog hold the full rationale and future scope.

## Current status

- RG-001 is complete: pnpm/Turborepo workspace, shared tooling, package boundaries, local environment templates, lockfile, and CI are in place.
- RG-002 is implemented: local Docker services, typed configuration, structured logging, and API/worker health endpoints are in place.
- CI runs the quality workflow on every branch push and pull request; merge only after its required checks succeed.
- `pnpm services:up` waits for PostgreSQL and Redis health checks for up to 60 seconds before process-health probes run.
- Run `pnpm services:up` and start the API and worker locally to complete the Docker and port-binding verification.
- Before RG-003, the test suite, coverage thresholds, and CI runtime smoke checks are committed and validated: frozen installation, formatting, linting, type checks, 13 unit tests, 100% configured coverage, and production builds pass. Docker Compose startup and bound-port checks remain for CI or a Docker-capable local environment.
- RustFS 1.0.7 replaces the unavailable MinIO image for local S3-compatible storage. The S3 endpoint, credentials, and ports remain unchanged. Its non-Docker quality gate and container startup need verification in CI or after installing the permanent Node/pnpm/Docker toolchain before RG-003.
- No product workflows are implemented yet.

## Required local environment

- Node.js 22 or later
- Corepack with pnpm 10 or later
- Docker Desktop or Docker Engine with the Compose v2 plugin

The workspace and CI commands assume all three are available. The command-line environment used for recent work did not provide them, so install them permanently before relying on local validation. A temporary Node 22/pnpm 10 toolchain regenerated the lockfile and validated the non-Docker gate; it does not replace a permanent setup.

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
