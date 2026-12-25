# Next task: personal next actions and notifications (RG-009)

RG-003 to RG-008 are done; steps 1 and 2 below are done and step 3 (`rg-009/outbox-relay`) is next. Build the backlog entry [RG-009](../IMPLEMENTATION_BACKLOG.md#rg-009-add-personal-next-actions-and-notifications): contributors know what needs their attention next.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser.

## Where things stand

- **Readiness and the delivery map** are complete from tables to screens: see [`README.md`](README.md) ("Conventions the code relies on") and [`DATA_MODEL.md`](../DATA_MODEL.md).
- **The outbox** is written with every mutation, and nothing reads it yet: no relay, queue, or job ([ADR 0001](../adr/0001-use-transactional-outbox.md), [ADR 0008](../adr/0008-outbox-table-relay-access-and-retention.md)). The worker only reports health.
- **`notification_deliveries`** is designed in `DATA_MODEL.md` and not created.
- **Patterns to follow:** repositories in `packages/db/src/repositories/`, routes in `apps/api/src/`, contracts in `packages/contracts/src/`, rules in `packages/domain/src/`, screens under `apps/web/src/app/orgs/[orgSlug]/`, and `apps/web/e2e/initiatives.e2e.ts`.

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
2. **What notifies whom:** ask before step 4. The starting proposal is only what concerns the member: a check they own, a decision they own, or a checkpoint assigned to them changes, or a blocker of theirs finishes. Email off until the member turns it on.

## Suggested steps

Proposed; the owner may change them. One branch and one pull request each, in order, each ending with the full gate from [`WORKFLOW.md`](WORKFLOW.md) (Hard rule 2 governs size).

1. Done. `rg-009/api-next-actions`: one read of the signed-in member's own open work (assigned checkpoints, owned checks and decisions), ordered by deterministic rules, each item saying why it is there.
2. Done. `rg-009/web-next-actions`: the screen for it, at `/orgs/{slug}/next-actions`.
3. `rg-009/outbox-relay`: the worker claims outbox rows and records in-app notifications once per event and member. A migration with row-level security: a risky step under the Definition of Done.
4. `rg-009/inbox`: the inbox API and screen, with preferences.
5. `rg-009/email`: reminders through the same flow, with a plain-text part.
6. `rg-009/live-updates`: SSE that reconnects and recovers what it missed. Mark RG-009 done and move this file to RG-010.
