# Relaygrid — Working Context

Keep this handoff short. Record only the product boundaries, implementation state, and decisions that affect current development. The project plan and backlog hold the full rationale and future scope.

## Current status

- RG-001 is complete: pnpm/Turborepo workspace, shared tooling, package boundaries, local environment templates, lockfile, and CI are in place.
- RG-002 is the active milestone: reproducible local services, typed configuration, structured logging, and process health/readiness checks.
- No product workflows are implemented yet.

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

1. **RG-002:** local services, typed configuration, logging, and health checks.
2. **RG-003/004:** authentication, tenant isolation, database conventions, API contracts, and transactional outbox.
3. **RG-005–007:** initiatives, checkpoints, dependencies, readiness, decisions, and deterministic risk signals.
4. **RG-008–010:** delivery map, personal queue, notifications, attachments, and release safeguards.

## Baseline commands

`pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` run the current workspace checks. Update this handoff only when the active milestone, architecture, or delivery sequence changes.
