# Next task: personal next actions and notifications (RG-009)

RG-003 to RG-008 are done; steps 1 to 5 below are done and step 6 (`rg-009/live-updates`) is next. Build the backlog entry [RG-009](../IMPLEMENTATION_BACKLOG.md#rg-009-add-personal-next-actions-and-notifications): contributors know what needs their attention next.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser.

## Where things stand

- **Readiness and the delivery map** are complete from tables to screens: see [`README.md`](README.md) ("Conventions the code relies on") and [`DATA_MODEL.md`](../DATA_MODEL.md).
- **The outbox** is written with every mutation, and the worker's relay reads it ([ADR 0008](../adr/0008-outbox-table-relay-access-and-retention.md)).
- **Notifications:** `notification_deliveries` holds a member's in-app notifications and when each was read; `notification_preferences` holds which of the three reasons they turned off (no row means all on), and the worker leaves those out. Both are the member's own: `packages/db/src/repositories/inbox.ts`, `apps/api/src/notifications/`, and `/orgs/{slug}/notifications`. Email is a fourth choice, off until turned on; the worker sends it (`apps/worker/src/mailer.ts`).
- **Patterns to follow:** repositories in `packages/db/src/repositories/`, routes in `apps/api/src/`, contracts in `packages/contracts/src/`, rules in `packages/domain/src/`, screens under `apps/web/src/app/orgs/[orgSlug]/`, and `apps/web/e2e/initiatives.e2e.ts`.

## Decisions carried over

1. **Privacy between members (the owner's rule):** no member may learn another member's personal details or the work assigned to them. An owner or assignee is shown to owners and operators, and to anyone else only when it is themselves (`apps/api/src/organizations/privacy.ts`), from the first commit of a route. A filter by owner must not get around this.
2. **Who may write:** owners and operators; contributors and viewers read.
3. **Observable events:** every create, update, and command writes an `activity_events` row and an outbox event in the same transaction; payloads hold names and dates, not personal data.
4. **Hard delete** with explicit commands ([ADR 0006](../adr/0006-hard-delete-delivery-records.md)).
5. **No opaque predictions:** summaries are deterministic, derived from records that the screen names, and never stored as truth.
6. **No client-sent ids** for new tenant tables: the server generates them.
7. **Partly tested is derived, never set by hand:** the screens say it when some checks passed and others are pending.
8. **What notifies a member (the owner's choice):** a checkpoint assigned to them changes, a check or decision they own changes, or something their checkpoint was waiting on is finished; never their own actions. Email stays off until the member turns it on.

## Decisions still open for the owner

1. **SMTP provider** and **brand identity:** ask once when a deployment or a brand is planned. Keep Mailpit and the neutral tokens until then.
2. **Losing work:** someone taken off a checkpoint, or whose check or decision is handed to another member, is not told, and neither is anyone when a blocker is cancelled rather than finished. Asked twice, not answered; ask before changing it.

## Suggested steps

Proposed; the owner may change them. One branch and one pull request each, in order, each ending with the full gate from [`WORKFLOW.md`](WORKFLOW.md) (Hard rule 2 governs size).

1. Done. `rg-009/api-next-actions`: one read of the signed-in member's own open work (assigned checkpoints, owned checks and decisions), ordered by deterministic rules, each item saying why it is there.
2. Done. `rg-009/web-next-actions`: the screen for it, at `/orgs/{slug}/next-actions`.
3. Done. `rg-009/outbox-relay`: the worker claims outbox rows and records in-app notifications once per event and member.
4. Done. `rg-009/inbox`: the inbox API and screen, with preferences, at `/orgs/{slug}/notifications`.
5. Done. `rg-009/email`: reminders through the same flow, with a plain-text part.
6. `rg-009/live-updates`: SSE that reconnects and recovers what it missed. Mark RG-009 done and move this file to RG-010.
