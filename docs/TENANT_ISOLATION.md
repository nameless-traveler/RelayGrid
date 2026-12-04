# Relaygrid — Tenant Isolation Notes (draft)

> Working note for RG-003 and RG-004. The goal is that one organization can never read or change another's data, even through a bug in a single route.

## Rules

1. Every tenant-owned table has a non-null `organization_id`.
2. The active organization is selected by the `/orgs/:orgSlug` path segment and authorized by the caller's own active membership ([ADR 0005](adr/0005-select-active-organization-from-url-path.md)). The slug only picks among the user's memberships; an `organization_id` in a query string or request body is never read.
3. Repositories take the organization from that context as an explicit parameter. There is no "get by id" without it.
4. Authorization is organization-scoped RBAC. Roles: owner, operator, contributor, viewer.
5. Cross-tenant lookups return "not found", not "forbidden", so identifiers do not leak existence.
6. Workers and outbox consumers carry `organization_id` on every event and re-check scope before delivering anything.
7. Logs, health endpoints, emails, and error messages must not include another tenant's data.

## Where it is enforced

| Layer      | Check                                                                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route      | Session guard, then membership from the slug (`requireMember`), then rejection of a client-sent `organization_id`; unauthenticated requests are rejected.                        |
| Use case   | Role check for the action with `requireRole` (for example, only operators may complete a checkpoint).                                                                            |
| Repository | Every query filters on `organization_id`; inserts set it from context.                                                                                                           |
| Database   | Non-null foreign keys, `(organization_id, ...)` indexes, and row-level security as a safety net ([ADR 0004](adr/0004-use-postgresql-row-level-security-as-defense-in-depth.md)). |

## Required tests (map to RG-003 acceptance criteria)

- Unauthenticated request to a protected route is rejected.
- Member of org A requesting an org B record by ID gets "not found", for read, update, and delete.
- A slug for an organization the user does not belong to, or does not exist, returns "not found". An `organization_id` in the query or body is ignored or rejected and never changes the active organization.
- A query run without an organization context returns no rows (row-level security fails closed).
- For each role: at least one allowed action and one denied action.
- A user in two organizations only sees the active organization's data.
- Worker delivery for an outbox event never includes records outside the event's organization.

## Decisions

- Row-level security as defense in depth: [ADR 0004](adr/0004-use-postgresql-row-level-security-as-defense-in-depth.md).
- Active organization chosen from the URL path and authorized by membership: [ADR 0005](adr/0005-select-active-organization-from-url-path.md).
- Deletion semantics (memberships are deactivated, not deleted): [ADR 0006](adr/0006-hard-delete-delivery-records.md).
- A shared cross-tenant test harness covers every route under `/v1/orgs/:orgSlug` by default: `apps/api/src/testing/tenant-harness.ts` and `tenant-isolation.integration.test.ts`. A route that is not declared in `tenantRouteSpecs` fails the test run, and so does a tenant route registered outside the guarded plugin.
