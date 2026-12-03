# ADR 0005: Select the active organization from the URL path

- **Status:** Proposed
- **Date:** 2026-12-03
- **Owners:** @nameless-traveler

## Context

A user can belong to several organizations, so every request needs one active organization. `docs/TENANT_ISOLATION.md` offers two options: a path prefix such as `/orgs/:slug`, or a value stored on the session. The same note says the active organization must never come from a URL, query string, or body. That rule is about trust: the identifier must be verified against the caller's membership and never accepted on its own.

Forces: notification emails and delivery-map links point at records in a specific organization. People work in several tabs. Better Auth's organization plugin supports an `activeOrganizationId` on the session, but a session value is shared by every tab.

## Decision

The organization is selected by a slug in the path and authorized by membership.

- Web routes live under `/orgs/:orgSlug/...`; API routes under `/v1/orgs/:orgSlug/...`.
- The auth hook resolves the authenticated user, looks up the active (not removed) membership for that user and slug, and puts the member and organization into the request context. Everything downstream reads the context only.
- A slug the user does not belong to and a slug that does not exist both return "not found".
- `organization_id` in a query string or body is never read. If present on a tenant-owned write, it is rejected as a validation error.
- Slugs are unique and immutable once created. A rename feature, if added later, needs redirects and its own ADR.
- The last-used organization is stored on the user to redirect `/` to the right place. It is a convenience and never an authorization input.

## Consequences

- Links in emails and notifications open the right organization, can be shared, and work in several tabs at once.
- The tenant-isolation test "same ID swapped into URL, query, and body does not change the active organization" is reworded. A body or query `organization_id` is ignored or rejected, and swapping the slug to an organization the user is not in returns "not found".
- Rule 2 in `docs/TENANT_ISOLATION.md` is reworded to match: the slug only selects among the user's own memberships.
- Every route takes one more path segment, and the shared test harness iterates routes with a slug parameter.
- A Better Auth session needs no organization state.

## Alternatives considered

- **Active organization stored on the session:** matches Better Auth's plugin and the original wording of rule 2, but a switch in one tab silently changes every other tab, and a deep link into another organization lands on "not found" until the user switches.
- **Organization id in a header:** easy for API clients, but invisible in links and browsers, and easy to forget in tests.

## Implementation notes

- Implemented in RG-003 step 3 (`rg-003/orgs-and-roles`). The shared cross-tenant harness in step 4 covers the slug cases.
- On acceptance, update `docs/TENANT_ISOLATION.md` (rule 2, required tests, decisions list) in the same pull request.
