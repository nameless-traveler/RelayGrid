# Decision record

Every product rule, limit, and permission that someone chose is one row here, so that a problem can be traced to the choice behind it. The owner asked for this on 2026-12-27.

- Add the row in the same patch as the change. **Verified** is ✓ once the owner has agreed with the decision; an empty cell means not yet, so the agent asks about it.
- Never edit what an old row says. When a choice changes, add a new row and write "replaced by" and its date in the old row's Why.
- Architecture choices keep their own page in [`adr/`](adr/README.md); this file links to it.
- Rows dated "earlier" were made before this file existed.

## Across the product

| Date    | Decision                                                                                                                                    | Why                                                                                                       | Where                                                     | Verified |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | -------- |
| earlier | No member learns another member's personal details or assigned work. Owners and operators see owners and assignees; others only themselves. | Privacy between members                                                                                   | `apps/api/src/organizations/privacy.ts`                   | ✓        |
| earlier | Owners and operators write; contributors and viewers read (see review history for the one exception).                                       | One clear line for who changes delivery records                                                           | API routes                                                | ✓        |
| earlier | The activity feed is for owners and operators only.                                                                                         | It shows other members' work                                                                              | `apps/api/src/activity/routes.ts`                         | ✓        |
| earlier | Deletes are real deletes, through explicit commands.                                                                                        | [ADR 0006](adr/0006-hard-delete-delivery-records.md). Right for now; the owner will check it again later. | [ADR 0006](adr/0006-hard-delete-delivery-records.md)      |          |
| earlier | Web and API share one origin; the Content-Security-Policy is enforced.                                                                      | [ADR 0009](adr/0009-serve-web-and-api-from-one-origin.md)                                                 | [ADR 0009](adr/0009-serve-web-and-api-from-one-origin.md) | ✓        |
| earlier | Neutral design and no brand until the owner chooses one; Mailpit until a deployment needs an SMTP provider.                                 | Both are the owner's to choose                                                                            | `packages/design-system`                                  | ✓        |

## RG-006 and RG-007: dependencies and readiness

| Date       | Decision                                                                                                                                                                                      | Why                                          | Where                              | Verified |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------- | -------- |
| earlier    | A dependency may link checkpoints of different initiatives in one organization.                                                                                                               | Delivery work crosses initiatives            | `packages/db`                      | ✓        |
| earlier    | A checkpoint with an unfinished dependency is `blocked`. Checking parts of it separately is for later.                                                                                        | It cannot be closed yet                      | `packages/domain/src/readiness.ts` | ✓        |
| earlier    | Due dates are compared in UTC.                                                                                                                                                                | One answer for every viewer                  | `packages/domain/src/readiness.ts` | ✓        |
| earlier    | No `waived` check outcome.                                                                                                                                                                    | Not needed now                               | Database check and contract        | ✓        |
| 2026-12-24 | "Partly tested" is worked out from check outcomes, never set by hand; a tested version is recorded, not a percentage.                                                                         | A label or percentage set by hand goes stale | Readiness screens                  | ✓        |
| 2026-12-24 | Every review is logged with its reviewer. Owners and operators see all names, others only their own. A contributor may pass or fail a check they own. Tested version required, note optional. | Someone is accountable for each result       | `apps/api/src/readiness/`          | ✓        |
| 2026-12-25 | Only owners and operators delete a readiness check.                                                                                                                                           | Deleting is an administrative act            | `apps/api/src/readiness/routes.ts` | ✓        |

## RG-009: next actions and notifications

| Date       | Decision                                                                                                                                       | Why                                           | Where                                           | Verified |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------- | -------- |
| 2026-12-25 | A checkpoint waiting on unfinished work is listed last in next actions; a check on it is not.                                                  | Partial testing can go ahead                  | `packages/domain/src/next-actions.ts`           | ✓        |
| 2026-12-25 | Notify only for: your assigned checkpoint changed, your check or decision changed, or something you waited on finished. Never your own action. | Fewer, useful notifications                   | `packages/domain/src/notifications.ts`          | ✓        |
| earlier    | Email is off until the member turns it on.                                                                                                     | No unasked email                              | `apps/api/src/notifications/`                   | ✓        |
| 2026-12-26 | An email that cannot be sent is retried for 24 hours, then dropped.                                                                            | One day is enough                             | `packages/db/src/repositories/notifications.ts` | ✓        |
| 2026-12-27 | Live updates say only that something changed. A connection lasts 60 seconds; a member holds at most 8.                                         | No data leaves by a second path; bounded load | `apps/api/src/notifications/stream.ts`          | ✓        |
| 2026-12-27 | A refresh updates the form fields nobody has typed in and keeps the others.                                                                    | Current values without losing typing          | `apps/web/src/edited-record.ts`                 | ✓        |

## RG-010: attachments

Built in step 1 (the API); the screens come next.

| Date       | Decision                                                                                                         | Why                                                                     | Where                                         | Verified |
| ---------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------- | -------- |
| 2026-12-27 | Files attach to checkpoints only.                                                                                | Already planned in the data model; others can follow                    | `packages/db/src/repositories/attachments.ts` | ✓        |
| 2026-12-27 | Types: PNG, JPEG, WebP, PDF, TXT, CSV.                                                                           | HTML and SVG can run scripts; archives hide contents                    | `packages/contracts/src/attachments.ts`       | ✓        |
| 2026-12-27 | Also DOCX and XLSX; old and macro-enabled Office formats are refused.                                            | Test reports often come in them                                         | `packages/contracts/src/attachments.ts`       | ✓        |
| 2026-12-27 | At most 10 MB per file and 20 files per checkpoint.                                                              | Enough for evidence; small storage                                      | `packages/contracts/src/attachments.ts`       | ✓        |
| 2026-12-27 | Everyone but viewers uploads, on checkpoints they can open.                                                      | Testers hold the evidence. Replaced by the 2026-12-27 upload row below. |                                               |          |
| 2026-12-27 | Only owners and operators delete a file.                                                                         | Same rule as deleting a check                                           | `apps/api/src/attachments/routes.ts`          | ✓        |
| 2026-12-27 | The uploader is recorded; others' names show to owners and operators only.                                       | Accountability with privacy                                             | `apps/api/src/attachments/routes.ts`          | ✓        |
| 2026-12-27 | Files download and do not open in the app; no virus scanning yet.                                                | Safest simple choice                                                    | `apps/api/src/attachments/storage.ts`         | ✓        |
| 2026-12-27 | Owners and operators upload to any checkpoint; contributors only to checkpoints assigned to them; viewers never. | Uploading is writing, so it stays with the work                         | `apps/api/src/attachments/routes.ts`          | ✓        |
| 2026-12-27 | An upload or download address works for 5 minutes.                                                               | Long enough for 10 MB, short if it leaks                                | `apps/api/src/attachments/routes.ts`          |          |
| 2026-12-27 | An upload that is never confirmed stops counting toward the 20 after 15 minutes.                                 | A failed upload must not block the checkpoint                           | `apps/api/src/attachments/routes.ts`          |          |
