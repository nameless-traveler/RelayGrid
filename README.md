# Relaygrid

> **Under active development — planning phase**

Relaygrid is a delivery-operations platform for teams coordinating deadline-driven initiatives. It helps teams map dependencies, readiness gates, decisions, and delivery risk across product launches, client onboarding, campaigns, and cross-functional releases.

Unlike a conventional task board, Relaygrid is designed around the operational questions that matter before a deadline: **What is blocked? What decision is missing? Which milestone is at risk? What should each person do next?**

## Status

This repository is being initialized. The first commit contains planning and project standards only; application code will be added incrementally in later milestones.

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

| Layer | Technology |
| --- | --- |
| Web | Next.js (App Router), TypeScript, Tailwind CSS, Radix UI, TanStack Query, Zustand |
| Visualization | React Flow, Visx, Motion for React |
| API | Fastify, REST, OpenAPI 3.1, Zod |
| Identity | Better Auth, magic links, WebAuthn passkeys, tenant-scoped RBAC |
| Data | PostgreSQL, Drizzle ORM, Redis, BullMQ |
| Storage | S3-compatible object storage with presigned uploads |
| Quality | Vitest, Playwright, Docker Compose, GitHub Actions |
| Operations | Vercel, Fly.io/Railway, Neon, Sentry, OpenTelemetry, Pino |

## Planned structure

```text
relaygrid/
├── apps/
│   ├── web/               # Next.js user experience
│   ├── api/               # Fastify REST/SSE service
│   └── worker/            # Background job processors
├── packages/
│   ├── contracts/         # Zod DTOs and OpenAPI contracts
│   ├── db/                # Drizzle schema and repositories
│   ├── design-system/     # Shared UI primitives and tokens
│   ├── domain/            # Framework-independent business rules
│   ├── config/            # Shared tooling configuration
│   └── observability/     # Logging and tracing utilities
├── infra/                 # Local Docker and deployment configuration
├── docs/                  # ADRs and API artifacts
└── .github/workflows/     # CI workflows
```

## Roadmap

1. **Foundation:** workspace, shared contracts, local services, auth, database migrations, and CI.
2. **Core delivery loop:** initiatives, checkpoints, dependencies, readiness, and delivery-map UI.
3. **Collaboration:** notifications, attachments, saved views, templates, and integrations.
4. **SaaS operations:** billing, administration, enterprise access controls, analytics, and webhooks.

## Installation

Installation instructions will be added once the application scaffold exists.

Expected local prerequisites: Node.js LTS, pnpm, Docker Desktop, and a PostgreSQL/Redis environment supplied by Docker Compose.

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
