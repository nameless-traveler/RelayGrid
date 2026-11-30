# Relaygrid — Agent Context

> **Purpose:** A concise, maintained handoff for contributors and coding agents.
>
> Update this document whenever a decision changes, a milestone is completed, or the delivery sequence changes. It supplies working context; it does not replace source code, tests, ADRs, or the project plan.

## Repository status

**Current phase:** RG-001 (developer foundation) is complete. RG-002 (local infrastructure and configuration validation) is next.

The repository now has a minimal, validated monorepo foundation:

- `README.md` — public overview and roadmap
- `docs/PROJECT_PLAN.md` — product and architecture plan
- `apps/web`, `apps/api`, and `apps/worker` — TypeScript package boundaries only; no product behavior yet
- `packages/*` — the planned shared package boundaries, each with a minimal TypeScript entry point
- Root pnpm/Turborepo, TypeScript, ESLint, Prettier, and CI configuration
- Application-specific `.env.example` files with local-only placeholder values

The current workspace commands are `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. The test runner is configured but no product tests exist yet.

Do **not** report any product feature as implemented until it has source code, appropriate automated verification, and user-facing documentation.

## Product in one sentence

Relaygrid is a multi-tenant delivery-operations product that helps cross-functional teams coordinate deadline-driven initiatives through dependency maps, readiness gates, decisions, and visible delivery risk.

## What makes the product distinct

Relaygrid is deliberately **not** a conventional project board, chat system, or code workspace. The heart of the product is the delivery map and readiness review:

- Work is modeled as initiatives, workstreams, checkpoints, dependencies, readiness checks, decisions, and risk signals.
- The main questions are: _what is blocked, what decision is missing, what milestone is at risk, and what should I do next?_
- The primary experience prioritizes temporal and dependency context over a generic task list.
- Real-time chat and embedded code editing are outside the core experience. Use an activity feed, notifications, and later integrations instead.

Read [the project plan](../PROJECT_PLAN.md) for the full vision and roadmap.

## Architectural decisions to preserve

| Decision          | Direction                                                                                             |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| Repository        | pnpm + Turborepo monorepo                                                                             |
| Applications      | `apps/web` (Next.js), `apps/api` (Fastify), `apps/worker` (BullMQ)                                    |
| Shared packages   | `domain`, `db`, `contracts`, `design-system`, `config`, `observability`                               |
| Data              | PostgreSQL and Drizzle migrations; Redis for queues/cache                                             |
| API               | Versioned REST with OpenAPI 3.1 and Zod edge validation                                               |
| Authentication    | Better Auth; magic links first, optional WebAuthn passkeys                                            |
| Authorization     | Organization-scoped data with roles: owner, operator, contributor, viewer                             |
| Live updates      | Server-Sent Events, not WebSocket chat                                                                |
| Async reliability | Transactional outbox → worker → notification/SSE delivery                                             |
| Files             | Direct, presigned S3-compatible object-storage uploads                                                |
| UI                | An original delivery-map/review experience; accessible custom design system built on Radix primitives |

### Boundary rule

Keep business rules framework-independent:

`HTTP route → schema/auth hook → application use case → repository/transaction → domain event → outbox`

Do not pass ORM objects into route handlers or UI components. Keep tenant scoping explicit at every data-access boundary.

## Data-model invariants

- Every tenant-owned record has an `organization_id` and audit timestamps.
- Dependencies are directed, cannot point to themselves, cannot be duplicated, and must not form a cycle.
- Activity events are append-only. Derived risk/readiness summaries must be reproducible from authoritative records.
- Commands that change business state write their domain event to the outbox in the same database transaction.
- Prefer explicit business commands (for example, completing a checkpoint) over opaque generic updates when an invariant or event is involved.

## Recommended implementation order

1. **RG-001 — complete**
   - The workspace, shared TypeScript/tooling configuration, environment templates, and CI checks are established.
2. **RG-002 — local infrastructure and configuration validation**
   - Add Docker Compose for PostgreSQL, Redis, Mailpit, and MinIO.
   - Add typed environment validation, structured logging, and health/readiness endpoints.
3. **Identity and tenancy**
   - Implement Better Auth, organizations, memberships, role checks, and tenant-safe request context.
   - Prove tenant isolation with integration tests before building feature screens.
4. **Core delivery model**
   - Implement initiatives, workstreams, checkpoints, ownership, statuses, and dates.
   - Add dependencies and cycle prevention, then readiness checks and decisions.
5. **Useful product loop**
   - Build the delivery map, timeline, activity feed, risk calculation, and personal “Next up” queue.
   - Add notification/outbox delivery and attachments.
6. **Polish and expansion**
   - Harden accessibility and performance, then add external links/integrations, saved views/templates, and SaaS/enterprise capabilities.

Each stage should leave the application runnable and tested. Do not scaffold all planned services in advance.

## Quality and security baseline

- Make all app flows keyboard-operable and target WCAG 2.2 AA.
- Use secure session cookies, rate limits, a CSP, boundary validation, signed upload URLs, and secrets outside Git.
- Add tests at the correct boundary: domain unit tests, database integration tests, OpenAPI contract tests, and critical Playwright user journeys.
- Correlate web/API/worker logs with request or event IDs. Add error tracking and traces when service boundaries are introduced.
- Keep commits focused; update the README and this handoff when an architectural commitment changes.

## Questions to resolve before or during implementation

- Confirm that **Relaygrid** is clear for trademark, domain, and social-handle use.
- Choose a concrete deployment combination from the planned options (for example, Vercel + Fly.io + Neon).
- Define the MVP risk-score inputs and how explanations appear in the UI.
- Decide whether initial invitations use email magic links only or include passkey enrollment immediately.
- Record significant choices as ADRs under `docs/adr/` once that directory exists.

## Scope guardrail

Do not broaden the MVP into a generic work-management suite. Before adding a feature, ask whether it helps a team understand or act on a delivery dependency, readiness condition, decision, or risk. If not, defer it unless there is a compelling validated user need.
