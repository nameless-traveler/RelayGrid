# Next task: initiatives and workstreams (RG-005)

The backlog entry is [RG-005](../IMPLEMENTATION_BACKLOG.md#rg-005-create-initiatives-and-workstreams): an authorized member can create and browse delivery initiatives. Data is scoped to the organization, invalid dates and statuses are refused with clear form errors, creating one yields an observable activity event, and the screens work by keyboard and on narrow viewports. RG-006 (checkpoints and dependencies) follows. RG-003 and RG-004 are done.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser.

## Where things stand

- **The tables are done** (steps 1 and 2): `initiatives`, `workstreams`, and `activity_events` in `packages/db/src/schema.ts`, migrations `0006` to `0009`, and the tests `packages/db/src/initiatives.integration.test.ts` and `activity-events.integration.test.ts`. What they enforce is in [`DATA_MODEL.md`](../DATA_MODEL.md): checks on status, name, and date order; composite foreign keys that keep every reference inside one organization; an append-only activity log whose actor must be the caller's own active membership. Step 3 added `POST` and `GET /v1/orgs/:orgSlug/initiatives` (`apps/api/src/initiatives/`, `packages/db/src/repositories/initiatives.ts`, `packages/contracts/src/initiatives.ts`); step 4 added `GET` and `PATCH` of one initiative; step 5 added the read-only feed `GET /v1/orgs/:orgSlug/activity` (`apps/api/src/activity/`, `packages/db/src/repositories/activity.ts`); nothing else writes to them yet.
- **The API conventions to follow** are in [`README.md`](README.md) ("Conventions the code relies on") and [`API_CONVENTIONS.md`](../API_CONVENTIONS.md): register tenant routes inside the scoped plugin in `apps/api/src/organizations/`, add each to `tenantRouteSpecs`, `contract.integration.test.ts`, and the OpenAPI operations, throw `ApiError`, paginate lists with the cursor from [ADR 0007](../adr/0007-standard-api-error-body-and-cursor-pagination.md), and persist the outbox event with `withOutbox` in the same transaction as the change.
- **The web app** has sign-in, `/orgs`, and `/orgs/{slug}` (the organization page), the design-system primitives, and a keyboard-only browser flow test (`apps/web/e2e/`, `pnpm test:e2e`) that every new screen extends. The planned stack ([`PROJECT_PLAN.md`](../PROJECT_PLAN.md)) is Next.js App Router, Tailwind CSS with CSS variables, Radix UI primitives, React Hook Form with Zod, and TanStack Query; the target is WCAG 2.2 AA.

## Decisions made (the owner may change them)

1. **Status values:** `planned` (the default), `active`, `on_hold`, `completed`, `cancelled`. Risk is derived from other records, so it is not a status.
2. **Optional fields:** dates and owner are optional. The database keeps an owner inside the organization; the domain layer must also check that a named owner is an _active_ member (the database cannot see `removed_at` through a foreign key).
3. **Deleting** an initiative that has workstreams is refused by the database. Delete is a later command (owner and operator, [ADR 0006](../adr/0006-hard-delete-delivery-records.md)) that removes the workstreams first and records each removal; it is not part of RG-005.
4. **Who may write:** following the conservative default in the README, owners and operators create and edit; contributors and viewers read. Change the `requireRole` lists if the product wants otherwise.
5. **Observable events:** every create and update writes an `activity_events` row and an outbox event in the same transaction, with the actor's membership. Types: `initiative.created`, `initiative.updated`, `workstream.created`, `workstream.updated`; an update's payload lists the fields that changed, with old and new values (names and dates, so keep them free of personal data; an erase path for a permanent log is a later decision). The actor is required, so the API always has a member to name; a system actor needs its own decision. The server sets nothing the database sets: never send an event id or time.
6. **Limits on values** (constants in `packages/contracts/src/initiatives.ts`): a name is one line of at most 120 characters with no control characters; dates are real calendar dates from 2000-01-01 to 2100-12-31, because the database also accepts `infinity` and far-future years. Change the constants if planning needs other bounds.
7. **Owner in responses:** an initiative carries `ownerUserId` only. Member names are shown to owners and operators only, so showing an owner's name to every member is a decision for the web step (see "Open follow-ups" in the README).
8. **Who reads the feed:** every member, like the initiatives whose changes it lists (an event's payload holds only names, dates, statuses, and user ids, never anything a member could not already read). Make it owners and operators only if later events carry more.

## Decisions still open for the owner

Neither blocks RG-005. Ask once, as one question, when a deployment or a brand is planned.

1. **SMTP provider.** Mailpit serves local and CI, and `SMTP_HOST`, `SMTP_PORT`, and `MAIL_FROM` are already environment settings. Real delivery (Resend, Postmark, Amazon SES, or the owner's own SMTP) needs credentials and TLS settings (`SMTP_USER`, `SMTP_PASSWORD`, secure flag). _Recommended:_ defer.
2. **Brand identity.** The web app ships a neutral, high-contrast token set (`packages/design-system`). Brand name, colors, and logo are the owner's call; keep the neutral tokens until they say otherwise.

## Suggested steps

One branch and one pull request each, in order. Each ends with the full gate from [`WORKFLOW.md`](WORKFLOW.md). Split further when a step is over the size target.

1. **Done:** `rg-005/db-initiatives`: the `initiatives` and `workstreams` tables, their row-level security, and the tests (checks, cross-organization references, isolation).
2. **Done:** `rg-005/db-activity-events`: the append-only `activity_events` table, with the actor policy, no foreign key on `subject_id`, no update or delete for the runtime role, and the tests for each.
3. **Done:** `rg-005/api-initiatives`: the contract schemas (create body, response, page), `POST` and `GET /v1/orgs/:orgSlug/initiatives`, validation with the field errors a form shows (trimmed one-line name of 1 to 120 characters; real `YYYY-MM-DD` dates from 2000 to 2100; an owner who is an active member; unknown keys refused, ids generated by the server), the activity and outbox events in the same transaction, and the matrix, contract, and OpenAPI entries. It was split from the by-id routes to stay reviewable.
4. **Done:** `rg-005/api-initiative-update`: `GET` and `PATCH /v1/orgs/:orgSlug/initiatives/:initiativeId` (every member reads; owners and operators change). The update body has every field optional (null clears a date or the owner; at least one field; unknown keys refused). The repository's `find` and `update` lock the row (`for update`), check dates and owner on the merged values (an owner is checked only when it changes), set `updated_at`, and write nothing (no event) when no value changed. The `initiative.updated` activity payload is `{ changes: { <field>: { from, to } } }` and its outbox event lists the changed field names. The matrix uses the seeded initiative id of each organization for the `:initiativeId` path, and a malformed id answers `404`.
5. **Done:** `rg-005/api-activity`: `GET /v1/orgs/:orgSlug/activity`, newest first, in cursor pages, filterable by `subjectType` and `subjectId`. Each event shows its type, subject, `actorUserId` (kept after the member is removed), payload, and `createdAt`. The cursor is `[exact time in microseconds, id]`, because the database stamps events with `now()` in microseconds and a JavaScript `Date` keeps only milliseconds; a subject id of another organization matches nothing, exactly like one that never existed.
6. `rg-005/api-workstreams`: the same for workstreams under an initiative.
7. `rg-005/web-initiatives`: the list and create screens (then the edit screen, and the workstreams, if the size needs a second part), with the browser flow test extended.
8. Mark RG-005 done in the backlog in the last pull request.
