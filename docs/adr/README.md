# Architecture Decision Records

Architecture Decision Records (ADRs) capture decisions that are significant, non-obvious, costly to reverse, or likely to be questioned by future contributors.

## When to create an ADR

Create one when choosing or changing:

- a persistent data model or data-isolation rule;
- a service boundary, API contract, or async-delivery mechanism;
- an authentication, authorization, storage, deployment, or observability approach;
- a library or platform that substantially shapes the product;
- an intentional deviation from `docs/PROJECT_PLAN.md` or `docs/agent-context/README.md`.

Do not use an ADR for routine refactors, small dependency upgrades, or implementation details that tests and code already make clear.

## Naming

Use a four-digit, incrementing number and a short kebab-case title:

```text
docs/adr/0001-use-transactional-outbox.md
```

Never renumber published ADRs.

## Template

```markdown
# ADR 0001: [Decision title]

- **Status:** Proposed | Accepted | Superseded by ADR XXXX | Deprecated
- **Date:** YYYY-MM-DD
- **Owners:** [names or GitHub handles]

## Context

What problem, constraints, and forces require a decision?

## Decision

What is being chosen? State the boundary of the choice precisely.

## Consequences

What improves, what becomes more difficult, and what follow-up work is required?

## Alternatives considered

- **Alternative:** Why it was not selected.
- **Alternative:** Why it was not selected.

## Implementation notes

Optional: links to issues, pull requests, migrations, or rollout/rollback notes.
```

## Existing baseline decisions

Until individual ADRs supersede them, the architectural direction documented in `docs/PROJECT_PLAN.md` and `docs/agent-context/README.md` is the project baseline.

## Index

| ADR                                                                   | Status             | Decision                                             |
| --------------------------------------------------------------------- | ------------------ | ---------------------------------------------------- |
| [0001](0001-use-transactional-outbox.md)                              | Accepted           | Transactional outbox for domain events               |
| [0002](0002-use-rustfs-for-local-object-storage.md)                   | Accepted           | RustFS for local S3-compatible storage               |
| [0003](0003-use-postgresql-18-locally.md)                             | Accepted           | PostgreSQL 18 for local development                  |
| [0004](0004-use-postgresql-row-level-security-as-defense-in-depth.md) | Accepted           | PostgreSQL row-level security as defense in depth    |
| [0005](0005-select-active-organization-from-url-path.md)              | Accepted           | Select the active organization from the URL path     |
| [0006](0006-hard-delete-delivery-records.md)                          | Accepted           | Hard-delete delivery records; deactivate memberships |
| [0007](0007-standard-api-error-body-and-cursor-pagination.md)         | Accepted           | Standard API error body and cursor pagination        |
| [0008](0008-outbox-table-relay-access-and-retention.md)               | Accepted           | Outbox table, relay access, and retention            |
| [0009](0009-serve-web-and-api-from-one-origin.md)                     | Accepted           | Serve the web app and the API from one origin        |
| [0010](0010-scan-uploads-with-clamav.md)                              | Superseded by 0011 | Scan uploads with ClamAV while they are confirmed    |
| [0011](0011-scan-uploads-in-the-worker.md)                            | Accepted           | Scan uploads in the worker                           |
| [0012](0012-invitations-by-email.md)                                  | Accepted           | Invitations by email                                 |
