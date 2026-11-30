# Relaygrid — Project Plan

> Planning-only artifact. No application code is included in this first phase.

## Product identity

**Recommended name: Relaygrid.** It suggests coordinated handoffs and a shared operational view without sounding like a conventional task-board product. Complete a trademark, domain, and social-handle search before adopting it publicly.

Alternatives: **WaypointHQ** (milestones and operational control), **Threadspan** (connected work across teams), **CadenceOS** (predictable delivery rhythm), and **Launchline** (launch coordination).

## Vision

Relaygrid is a delivery-operations workspace for product, marketing, engineering, and client-services teams running time-bound initiatives such as launches, onboarding programs, campaigns, and cross-functional releases.

Instead of a list of independent tickets, Relaygrid makes commitments, dependencies, decision gates, and delivery risk first-class. Delivery leads see which milestone is at risk and which decision is blocking progress; contributors see a focused personal queue with context for each handoff.

The central interface is a delivery map: a timeline and dependency graph anchored to milestones, workstreams, owners, and readiness checks. It is designed for coordinating real deadlines, not merely recording tasks.

## Originality guardrails

Relaygrid is an independent product inspired only by the broad project-management problem space. It must not copy source code, assets, screens, names, folder layouts, or interaction patterns from another repository.

- Use a pnpm workspace monorepo, not a separate frontend/backend split.
- Model initiatives, checkpoints, dependencies, decision records, and signals in PostgreSQL—not generic document-oriented projects and tasks.
- Build a delivery-map and readiness-review experience—not a dashboard/workspace/messages page set.
- Use versioned REST resources with OpenAPI contracts and an event outbox.
- Use product-owned, passkey-capable authentication and tenant-scoped authorization.
- Do not make embedded code editing or real-time chat the defining experience; use activity feeds and integrations for context instead.

## Technical stack

| Area              | Choice                                                      | Rationale                                                                                 |
| ----------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Language/runtime  | TypeScript + Node.js LTS                                    | Shared type system across web, API, workers, and packages.                                |
| Workspace         | pnpm workspaces + Turborepo                                 | Clear boundaries and cached builds.                                                       |
| Web               | Next.js App Router                                          | Server-rendered initial screens, nested layouts, streaming, and React Server Components.  |
| Styling/UI        | Tailwind CSS, CSS variables, Radix UI, custom design system | Tokenized responsive UI with accessible primitives and an original visual identity.       |
| State/forms       | TanStack Query, Zustand, React Hook Form, Zod               | Separate server cache from small local UI state; use typed forms.                         |
| Visualization     | React Flow + Visx                                           | Interactive dependency map and composable analytical charts.                              |
| Live updates      | Server-Sent Events                                          | Simple resilient server-to-client activity and risk stream.                               |
| Motion            | Motion for React                                            | Subtle transitions that clarify state changes.                                            |
| API               | Fastify, REST, OpenAPI 3.1                                  | Encapsulated plugins, explicit contracts, validation, and integration-friendly resources. |
| Auth              | Better Auth, magic links, optional WebAuthn passkeys        | Product-controlled passwordless authentication.                                           |
| Authorization     | Tenant membership and RBAC                                  | All business data scoped to an organization; roles: owner, operator, contributor, viewer. |
| Database          | PostgreSQL + Drizzle ORM                                    | Transactions, constraints, joins, recursive queries, JSONB, and typed SQL migrations.     |
| Async             | Redis + BullMQ                                              | Durable retries for notification, export, and integration jobs.                           |
| Uploads           | S3-compatible object storage                                | Direct presigned uploads keep large files out of API instances.                           |
| Local environment | Docker Compose                                              | Reproducible PostgreSQL, Redis, Mailpit, and MinIO services.                              |
| Deployment        | Vercel, Fly.io/Railway, Neon                                | Independently scalable web, API, worker, and database services.                           |
| CI/CD             | GitHub Actions + Changesets                                 | Quality gates, migration verification, and preview deployments.                           |
| Observability     | Pino, Sentry, OpenTelemetry, Grafana Cloud                  | Correlated logs, errors, traces, and service-level signals.                               |

## Architecture

```text
relaygrid/
├── apps/
│   ├── web/                    # Next.js product and marketing surfaces
│   ├── api/                    # Fastify REST/SSE service
│   └── worker/                 # BullMQ processors and scheduled jobs
├── packages/
│   ├── domain/                 # Pure business rules and use cases
│   ├── db/                     # Drizzle schema, migrations, repositories
│   ├── contracts/              # Zod DTOs and OpenAPI contract types
│   ├── design-system/          # Tokens and accessible UI primitives
│   ├── config/                 # Shared tooling configuration
│   └── observability/          # Logging and tracing helpers
├── infra/                      # Docker and deployment configuration
├── docs/                       # ADRs and generated API artifacts
└── .github/workflows/          # CI workflows
```

### Web

- Route groups separate `(marketing)`, `(auth)`, and authenticated `(app)` surfaces.
- Feature slices are `delivery-map`, `checkpoints`, `readiness`, `inbox`, and `settings`; avoid a generic pages/components split.
- Server Components fetch initial data. Client islands own graph manipulation, command forms, filters, and SSE subscriptions.
- The design system has reusable primitives such as `Button`, `Dialog`, `DataTable`, and `StatusPill`; domain UI is added only for real reuse.

### API and jobs

`HTTP route → request schema/auth hook → application use case → repository/transaction → domain event → outbox`.

- Versioned resources: `/v1/organizations`, `/v1/initiatives`, `/v1/workstreams`, `/v1/checkpoints`, `/v1/dependencies`, `/v1/signals`, `/v1/attachments`, and `/v1/notifications`.
- Use explicit command endpoints where raw CRUD hides meaning, for example `POST /v1/checkpoints/:id/complete`.
- Persist outbox events in the same transaction as the business change. Workers deliver notifications and publish SSE updates, so events are not lost between request completion and delivery.
- Validate the OpenAPI document with contract tests; run repository integration tests against PostgreSQL and Redis containers.

### Data model

Core tables: `organizations`, `memberships`, `initiatives`, `workstreams`, `checkpoints`, `checkpoint_assignees`, `dependency_edges`, `readiness_checks`, `risk_signals`, `decision_records`, `attachments`, `activity_events`, `notification_deliveries`, and `outbox_events`.

Each tenant-owned table has `organization_id`, audit timestamps, and indexes aligned to organization-scoped lists. Constraints prevent self-dependencies and duplicate edges; application logic detects cycles before adding dependency edges. `activity_events` is append-only, while live risk summaries are derived from authoritative records.

## Roadmap

### MVP

- Organization setup, invitations, membership roles, magic-link sign-in, and passkey enrollment.
- Initiatives, workstreams, checkpoints, owners, dates, and statuses.
- Directed dependencies with cycle prevention, dependency-map, and timeline views.
- Readiness checks, decision outcomes, blocked/at-risk signals, and an activity feed.
- Personal next-action queue, search, filters, email/in-app reminders, and direct attachment uploads.
- Responsive accessible UI, Docker local environment, migrations, CI, unit, integration, and critical browser-flow tests.

### Version 2

- Mentions, discussion threads on decisions/checkpoints, and digest preferences.
- Saved views, workload/capacity signals, templates, duplication, CSV import/export.
- External links and later syncs for GitHub, Linear, Slack, and calendar events.

### Version 3

- Stripe billing, usage limits, trials, organization administration, and invoices.
- SSO/SAML, SCIM, audit-log export, retention controls, API keys, and webhooks.
- Organization analytics, support tools, and multi-region deployment strategy.

### Stretch goals

- AI delivery briefs based only on tenant-authorized records with source citations.
- Milestone snapshots and simulated dependency/date impact views.
- Explainable risk forecasting based on historical delivery signals.
- Offline-capable mobile review mode with conflict-aware synchronization.

## Engineering bar

- Keep domain rules framework-independent; never leak ORM types into routes or UI.
- Enforce tenant scoping, least privilege, secure cookies, rate limits, CSP, signed uploads, encrypted secrets, and dependency scanning.
- Target WCAG 2.2 AA with keyboard-operable graph interactions, visible focus, semantic structure, high contrast, reduced motion, and touch-friendly layouts.
- Use server rendering, cursor pagination, indexes, background aggregation, and performance budgets.
- Test domain logic, repositories, contracts, and critical browser paths; instrument request IDs, logs, traces, and alerts.

## Résumé entry (use only after implementation)

**Relaygrid — Delivery Operations Platform**
Multi-tenant SaaS platform for mapping cross-functional delivery dependencies, readiness gates, and risks.

**Technologies:** TypeScript, Next.js, Fastify, PostgreSQL, Drizzle ORM, Redis/BullMQ, Better Auth, Docker, GitHub Actions, OpenAPI, React Flow, Tailwind CSS, Sentry/OpenTelemetry.

- Architected a TypeScript monorepo with independently deployable Next.js, Fastify, and worker applications plus shared domain, data, contract, and design-system packages.
- Modeled tenant-scoped delivery workflows in PostgreSQL, including checkpoints, directed dependencies, readiness checks, and append-only activity events.
- Built an interactive dependency-map experience that surfaces blocking relationships, milestone health, and prioritized next actions.
- Implemented passwordless authentication with tenant-scoped RBAC and an auditable event trail for delivery-critical changes.
- Designed live activity and asynchronous notification flows using an outbox pattern, Redis-backed workers, and SSE.
- Established Docker local development and CI gates for linting, type checking, migrations, integration tests, and critical browser paths.

Remove unbuilt features from a résumé until they are implemented and can be discussed confidently.

## Repository metadata

- **Name:** `relaygrid`
- **Description:** `A delivery-operations platform for mapping dependencies, readiness gates, and risks across cross-functional initiatives.`
- **Initial commit:** `chore: initialize Relaygrid project plan`
- **Topics:** `typescript`, `nextjs`, `fastify`, `postgresql`, `saas`, `workflow-automation`, `delivery-operations`, `monorepo`, `openapi`, `project-planning`
- **License:** MIT
