# Next task: what a check was tested on, then the delivery map (RG-008)

RG-003 to RG-007 are done. Start with the small step the owner agreed to (step 1 below), then the backlog entry [RG-008](../IMPLEMENTATION_BACKLOG.md#rg-008-build-the-delivery-map-and-timeline): the initiative's critical relationships are understandable at a glance.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser.

## Where things stand

- **Readiness** is complete from tables to screens: see [`README.md`](README.md) ("Conventions the code relies on") and [`DATA_MODEL.md`](../DATA_MODEL.md).
- **Dependencies** are listed per checkpoint (`GET .../checkpoints/{checkpointId}/dependencies`). Nothing yet answers the whole graph of an initiative, which the map needs.
- **Patterns to follow:** repositories in `packages/db/src/repositories/`, routes in `apps/api/src/`, contracts in `packages/contracts/src/`, rules in `packages/domain/src/`, screens under `apps/web/src/app/orgs/[orgSlug]/initiatives/`, and `apps/web/e2e/initiatives.e2e.ts`, which every new screen extends.

## Decisions carried over

1. **Privacy between members (the owner's rule):** no member may learn another member's personal details or the work assigned to them. An owner or assignee is shown to owners and operators, and to anyone else only when it is themselves (`apps/api/src/organizations/privacy.ts`), from the first commit of a route. A filter by owner must not get around this.
2. **Who may write:** owners and operators; contributors and viewers read.
3. **Observable events:** every create, update, and command writes an `activity_events` row and an outbox event in the same transaction; payloads hold names and dates, not personal data.
4. **Hard delete** with explicit commands ([ADR 0006](../adr/0006-hard-delete-delivery-records.md)).
5. **No opaque predictions:** summaries are deterministic, derived from records that the screen names, and never stored as truth.
6. **No client-sent ids** for new tenant tables: the server generates them.
7. **Partly tested is derived, never set by hand:** the screens say it when some checks passed and others are pending.

## Decisions still open for the owner

1. **SMTP provider** and **brand identity:** ask once when a deployment or a brand is planned. Keep Mailpit and the neutral tokens until then.

## Suggested steps

Proposed; the owner may change them. One branch and one pull request each, in order, each ending with the full gate from [`WORKFLOW.md`](WORKFLOW.md) (Hard rule 2 governs size).

1. `rg-007/check-evidence` (agreed with the owner): a tested version or commit (typed text, not a percentage) and a stage note on a readiness check, through the table, API, and screens; show "passed on version X" so someone can decide to retest, and keep the earlier note when a check is reset (risky: a migration, so one independent review). The app is not connected to git.
2. `rg-008/api-map`: one read of an initiative's checkpoints, their dependency edges, dates, and readiness level, bounded for large initiatives.
3. `rg-008/web-map-list`: the keyboard-accessible structured view first, with filters (workstream, owner, status, risk) kept in the address.
4. `rg-008/web-timeline`: the visual map and timeline on the same data, and a measured first performance figure. Mark RG-008 done and move this file to RG-009.
