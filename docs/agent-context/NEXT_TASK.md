# Next task: readiness checks and decisions (RG-007)

The backlog entry is [RG-007](../IMPLEMENTATION_BACKLOG.md#rg-007-add-readiness-checks-and-decisions): a milestone's readiness is visible and explainable. RG-003 to RG-006 are done, and so are steps 1 to 3 below. Start at step 4.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser.

## Where things stand

- **The tables and the API** for readiness checks and decisions exist: [`DATA_MODEL.md`](../DATA_MODEL.md) lists the columns and the values of `outcome` and `state`; the routes are in the OpenAPI document and `apps/api/src/readiness/`. A checkpoint with checks, or an initiative with decisions, cannot be deleted, so a later delete command removes them first.
- **The summaries** exist: `GET .../checkpoints/{checkpointId}/readiness` and `.../initiatives/{initiativeId}/readiness` answer a level, the reasons with the record behind each, and `moreReasons` past 100. The screens (step 4) render them as they come, with no rules of their own, and link each reason to its record.
- **Patterns to follow:** RG-006 is the closest one. Repositories in `packages/db/src/repositories/` (`checkpoints.ts`: lock the row, write nothing when nothing changes, activity and outbox events in one transaction), routes in `apps/api/src/checkpoints/` and `apps/api/src/dependencies/`, contracts in `packages/contracts/src/`, screens under `apps/web/src/app/orgs/[orgSlug]/initiatives/`, and `apps/web/e2e/initiatives.e2e.ts`, which every new screen extends. The conventions are in [`README.md`](README.md) ("Conventions the code relies on") and [`API_CONVENTIONS.md`](../API_CONVENTIONS.md).

## Decisions that bind RG-007

1. **Privacy between members (the owner's rule):** no member may learn another member's personal details or the work assigned to them. A check's or decision's owner is shown to owners and operators, and to anyone else only when it is themselves (`apps/api/src/organizations/privacy.ts`), from the first commit of a route.
2. **Who may write:** owners and operators; contributors and viewers read.
3. **Observable events:** every create, update, and command writes an `activity_events` row and an outbox event in the same transaction; payloads hold names and dates, not personal data.
4. **Hard delete** with explicit commands ([ADR 0006](../adr/0006-hard-delete-delivery-records.md)).
5. **No opaque predictions:** summaries are deterministic, derived from records that the screen names, and never stored as truth.
6. **No client-sent ids** for new tenant tables: the server generates them.

## Decisions still open for the owner

None of these blocks step 4.

1. **SMTP provider** and **brand identity:** ask once when a deployment or a brand is planned. Keep Mailpit and the neutral tokens until then.

## Suggested steps

Proposed; the owner may change them. One branch and one pull request each, in order, each ending with the full gate from [`WORKFLOW.md`](WORKFLOW.md) (Hard rule 2 governs size).

1. `rg-007/db-readiness`: the two tables with row-level security, composite foreign keys, privileges, and integration tests. State the values of `outcome` and `state` in the pull request (risky: migrations and row-level security, so one independent review).
2. `rg-007/api-readiness`: routes for checks and decisions, with owners masked, events, the matrix, contract, and OpenAPI entries.
3. `rg-007/domain-summary`: the readiness and risk rules as pure code with tests for normal and edge cases, and the API that answers a summary with the records behind it.
4. `rg-007/web-readiness`: the screens, extending the browser flow test. Mark RG-007 done in the backlog and move this file to RG-008 in this pull request.
