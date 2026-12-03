# ADR 0004: Use PostgreSQL row-level security as defense in depth

- **Status:** Accepted
- **Date:** 2026-12-03
- **Owners:** @nameless-traveler

## Context

Every tenant-owned table carries `organization_id`, and repositories filter on it explicitly (`docs/TENANT_ISOLATION.md`). That is one layer. A single forgotten filter in one repository method would still leak data across organizations, and the product's core promise is that this cannot happen. The open question was whether to add PostgreSQL row-level security (RLS) as a second layer or rely on repository scoping plus tests.

Forces: production runs on Neon behind a pooled connection, so session-level settings cannot be trusted across requests. Workers and the outbox relay legitimately read across organizations. Better Auth owns `users` and session tables, which are global rather than tenant-owned.

## Decision

Enable RLS on every tenant-owned table, as a safety net behind repository scoping, not a replacement for it.

- Tables use `ENABLE` and `FORCE ROW LEVEL SECURITY`. The policy compares `organization_id` with `current_setting('app.organization_id', true)::uuid`. An unset setting matches nothing, so a missing context fails closed.
- The API and worker connect as a dedicated runtime role without `BYPASSRLS` that does not own the tables. Migrations run as a separate owner role.
- The transaction helper (RG-004) sets the context with `set_config('app.organization_id', $1, true)` (the `SET LOCAL` form) at the start of every tenant-scoped transaction. Session-level `SET` is not used, because pooled connections are shared. Tenant-scoped queries therefore always run inside a transaction.
- `memberships` also needs to be readable by `user_id` to list a user's organizations, so its policy additionally accepts `user_id = current_setting('app.user_id', true)::uuid`. `users`, sessions, and `organizations` are not tenant-owned by column and are handled by their own access rules.
- The outbox relay uses a narrow role or policy that can poll `outbox_events` across organizations. It sets the event's `organization_id` before delivering anything, which matches rule 6 in `TENANT_ISOLATION.md`.

## Consequences

- A repository bug that omits the organization filter returns no rows or fails, instead of leaking data.
- Tenant-scoped code paths must go through the transaction helper; there is no ad hoc query on the runtime role.
- Tests that cover RLS need a real PostgreSQL instance. CI already provides one in RG-003 step 1.
- Slightly more setup per new tenant table: a policy in the same migration, and a harness case proving it.
- Queries on RLS tables carry a small planner cost; the `(organization_id, ...)` indexes already in the data model keep it negligible.

## Alternatives considered

- **Repository scoping and tests only:** simplest, but one missed filter becomes a cross-tenant leak with no second line of defense.
- **Schema or database per tenant:** strongest isolation, but it multiplies migrations and operations and fits poorly with Neon and Drizzle at this stage.
- **RLS with session-level settings:** unsafe on pooled connections, where settings leak between requests.

## Implementation notes

- RG-003 step 1 delivers the migration workflow, run as the owner role. The runtime role (no `BYPASSRLS`, not the table owner) and the first tenant policy (`memberships`) land together in RG-003 step 3, when the request context exists, so the role is created alongside code that uses it.
- RG-003 step 4 adds a harness case that runs a query without context and expects zero rows.
