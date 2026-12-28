# Next task: secure attachments and production safeguards (RG-010)

RG-003 to RG-009 are done. Build the backlog entry [RG-010](../IMPLEMENTATION_BACKLOG.md#rg-010-add-secure-attachments-and-production-safeguards): teams can safely attach supporting material and deploy a dependable MVP.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser.

## Where things stand

- **Readiness and the delivery map** are complete from tables to screens: see [`README.md`](README.md) ("Conventions the code relies on") and [`DATA_MODEL.md`](../DATA_MODEL.md).
- **The outbox** is written with every mutation, and the worker's relay reads it ([ADR 0008](../adr/0008-outbox-table-relay-access-and-retention.md)).
- **Notifications:** `notification_deliveries` holds a member's in-app notifications and when each was read; `notification_preferences` holds which of the three reasons they turned off (no row means all on), and the worker leaves those out. Both are the member's own: `packages/db/src/repositories/inbox.ts`, `apps/api/src/notifications/`, and `/orgs/{slug}/notifications`. Email is a fourth choice, off until turned on; the worker sends it (`apps/worker/src/mailer.ts`). Open pages follow changes through `/v1/orgs/:orgSlug/changes`.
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

Every chosen rule and limit, including those for RG-010, is in [`DECISIONS.md`](../DECISIONS.md).

## Decisions still open for the owner

1. **SMTP provider** and **brand identity:** ask once when a deployment or a brand is planned. Keep Mailpit and the neutral tokens until then.
2. **Losing work:** someone taken off a checkpoint, or whose check or decision is handed to another member, is not told, and neither is anyone when a blocker is cancelled rather than finished. Asked twice, not answered; ask before changing it.
3. **A record of emails that could not be sent:** after a day of failures an email is dropped, and only the worker's log says so. The owner wants to decide later whether to keep a record in the database; a permanent one seemed too harsh.
4. **A removed member's open page:** it keeps what it showed until they move to another page or reload. Clearing it at once would be a small change.
5. **Error tracking and traces (ask before `rg-010/observability`):** whether to send errors to an outside service (the plan names Sentry, with OpenTelemetry for traces) and what may be in them.

## Suggested steps

Proposed; the owner may change them. One branch and one pull request each, in order, each ending with the full gate from [`WORKFLOW.md`](WORKFLOW.md) (Hard rule 2 governs size).

1. `rg-010/attachments-api`: done.
2. `rg-010/attachment-screens`: done.
3. `rg-010/observability` (**next**): error tracking and traces at service boundaries.
4. `rg-010/operations`: deployment, rollback, migration, backup and recovery, and incident basics. For the change stream: serve over HTTP/2, and run one API process or give all of them one key for its values. For storage: run `storage:setup` with the deployed `WEB_BASE_URL`, set the web app's `STORAGE_ORIGIN`, serve storage over HTTPS, and use a store that supports bucket CORS rules (`storage:setup` replaces the ones there).
5. `rg-010/upload-scanning`: scan uploads for viruses before a file can be listed or downloaded (the owner asked for this later). Choosing the scanner is a question for the owner.
6. `rg-010/release-review`: critical journeys in CI, a security review, and an accessibility pass.

## Asked for later

- **A how-it-works diagram** (the owner, 2026-12-27): an interactive picture, SVG or similar, showing what happens when someone clicks, which parts handle it, and the tech stack at a high level, for someone new to Relaygrid. Not part of a step yet; build it when the owner asks.
