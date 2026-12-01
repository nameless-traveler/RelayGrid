# Relaygrid — Tenant Isolation Notes (draft)

> Working note for RG-003 and RG-004. The goal is that one organization can never read or change another's data, even through a bug in a single route.

## Rules

1. Every tenant-owned table has a non-null `organization_id`.
2. The active organization comes from the authenticated membership in the request context, never from a URL, query string, or request body.
3. Repositories take the organization from that context as an explicit parameter. There is no "get by id" without it.
4. Authorization is organization-scoped RBAC. Roles: owner, operator, contributor, viewer.
5. Cross-tenant lookups return "not found", not "forbidden", so identifiers do not leak existence.
6. Workers and outbox consumers carry `organization_id` on every event and re-check scope before delivering anything.
7. Logs, health endpoints, emails, and error messages must not include another tenant's data.

## Where it is enforced

| Layer      | Check                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Route      | Auth hook resolves the member and organization; unauthenticated requests are rejected.                                                      |
| Use case   | Role check for the action (for example, only operators may complete a checkpoint).                                                          |
| Repository | Every query filters on `organization_id`; inserts set it from context.                                                                      |
| Database   | Non-null foreign keys and `(organization_id, ...)` indexes. Evaluate Postgres row-level security as an extra safety net (decide in an ADR). |

## Required tests (map to RG-003 acceptance criteria)

- Unauthenticated request to a protected route is rejected.
- Member of org A requesting an org B record by ID gets "not found", for read, update, and delete.
- The same ID swapped into the URL, query, and body does not change the active organization.
- For each role: at least one allowed action and one denied action.
- A user in two organizations only sees the active organization's data.
- Worker delivery for an outbox event never includes records outside the event's organization.

## Decisions to make

- Row-level security: add it as defense in depth, or rely on repository scoping plus tests?
- How the active organization is chosen for users in several organizations (path prefix such as `/orgs/:slug` versus a session value).
- Whether integration tests run every protected route through a shared "cross-tenant access" test harness, so new routes are covered by default.
