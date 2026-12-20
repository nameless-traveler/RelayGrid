# Next task: checkpoints and dependencies (RG-006)

The backlog entry is [RG-006](../IMPLEMENTATION_BACKLOG.md#rg-006-add-checkpoints-and-dependencies): teams can express meaningful delivery commitments and blockers. Checkpoints belong to a workstream and have assignees, a status, and a date; dependency edges are directed, unique, and acyclic; completing and reopening a checkpoint are explicit commands with domain events; an initial dependency list view comes before any graph. RG-007 (readiness checks and decisions) follows. RG-003, RG-004 and RG-005 are done, and **steps 1 and 2 of RG-006 (the tables, and the rules for adding an edge) are done**; the steps below start at 3.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser.

## Where things stand

- **RG-006 step 2 is done:** `createDependencyRepository(db).add(context, { fromCheckpointId, toCheckpointId })` (`packages/db/src/repositories/dependencies.ts`) creates an edge, and nothing else may. It answers `{ ok: false, reason: 'invalid', problems: ['self_dependency' | 'duplicate_dependency' | 'would_create_cycle'] }`, `not_found` (either checkpoint is missing or another organization's), or `not_a_member`, and writes a `dependency.added` activity event (subject type `dependency`, subject id the edge id, payload with both checkpoint ids and titles) and outbox event in the same transaction. The pure rule is `findDependencyProblem` (`dependency-rules.ts`); the lock is `lockDependencyGraph`, which any later code that must not interleave with an edge insert takes too. Step 4 adds `remove` and `list` to the same repository, and the route's error mapping of the three problems.
- **RG-006 step 1 is done:** the tables `checkpoints`, `checkpoint_assignees`, and `dependency_edges` are in `packages/db/src/schema.ts` (migrations `0010` and `0011`), with the checks and privileges in [`DATA_MODEL.md`](../DATA_MODEL.md). Two limits bind the next steps: the runtime role cannot row-lock an assignee or an edge (`for update` needs `UPDATE`, which it does not have), so lock the checkpoint (as the other repositories lock their row) or take the organization advisory lock; and no route may accept an `id` from the client for these tables, because a global primary key tells a caller whether another organization has that id (a follow-up for every delivery table).
- **RG-005 is done** (initiatives and workstreams: tables, API, screens). The tables `initiatives`, `workstreams`, and `activity_events` are in `packages/db/src/schema.ts` (migrations `0006` to `0009`); what they enforce is in [`DATA_MODEL.md`](../DATA_MODEL.md). The API routes are in `apps/api/src/initiatives/`, `apps/api/src/workstreams/`, and `apps/api/src/activity/`, the repositories in `packages/db/src/repositories/`, the contracts in `packages/contracts/src/`. **Use them as the pattern for every new route:** a repository that locks the row (`for update`) and checks the merged values, an update that writes nothing (no event) when no value changed, an activity event `{ changes: { field: { from, to } } }` and an outbox event in the same transaction (`withOutbox`), a route-level `maskOwner` (`apps/api/src/organizations/privacy.ts`) for any member named in a response, and a `404` that is the same for a missing record, another organization's record, and a malformed id.
- **The web screens** are in `apps/web/src/app/orgs/[orgSlug]/initiatives/`: the list, the create page, the initiative page with its edit form, and the workstream list, create page, and page. Reuse `apps/web/src/initiative-form.ts` (problem texts and what an API answer means to a form), `owner-select.tsx` (an owner or assignee chosen from the members), `owners.ts`, and the server reads in `initiatives.ts`, `workstreams.ts`, and `members.ts` as the pattern. Only owners and operators may read the members, so a page asks for them only after `canManageInitiatives(role)`. `apps/web/e2e/initiatives.e2e.ts` is the browser flow test every new screen extends.
- **The API conventions** are in [`README.md`](README.md) ("Conventions the code relies on") and [`API_CONVENTIONS.md`](../API_CONVENTIONS.md): register tenant routes inside the scoped plugin in `apps/api/src/organizations/`, add each to `tenantRouteSpecs`, `contract.integration.test.ts`, and the OpenAPI operations, throw `ApiError`, paginate lists with the cursor from [ADR 0007](../adr/0007-standard-api-error-body-and-cursor-pagination.md).

## Decisions carried over (they bind RG-006)

1. **Privacy between members (the owner's rule):** no member may learn another member's personal details or the work assigned to them. Any response that names a member (an assignee, an actor) shows that member to owners and operators, and to anyone else only when it is themselves. Apply it from the first commit of a route, not as a later patch. Checkpoint assignees are the next case: a contributor or viewer sees an assignee only when it is themselves, the same for every list and every event.
2. **Who may write:** owners and operators; contributors and viewers read (change the `requireRole` lists if the product wants otherwise).
3. **Observable events:** every create, update, and command writes an `activity_events` row and an outbox event in the same transaction, with the actor's membership; payloads hold names and dates, not personal data.
4. **Hard delete** with explicit commands ([ADR 0006](../adr/0006-hard-delete-delivery-records.md)): a checkpoint that no longer applies becomes `cancelled`; deletion is for records created by mistake and is a later command. Deleting an initiative with workstreams (and now checkpoints) is a later command that removes the children first and locks the initiative before it does.

## Proposed for RG-006 (the owner may change them)

1. **Checkpoint status:** `not_started` (the default), `in_progress`, `completed`, `cancelled`; `completed_at` is set by the complete command and cleared by reopen. A status change that carries meaning (complete, reopen, cancel) is a command endpoint (`POST /v1/orgs/:orgSlug/checkpoints/:id/complete`), not a field of `PATCH`.
2. **Assignees** are active members (the domain layer checks `removed_at`, as for owners), unique per checkpoint, and set and cleared through their own routes.
3. **Dependency edges** are directed: an edge from A to B means A blocks B (B cannot be finished before A), as in `DATA_MODEL.md`. They are unique, never from a checkpoint to itself, and acyclic. The database (step 1, done) keeps both ends in one organization (composite foreign keys), holds the unique pair and `from <> to`, and gives the runtime role no `UPDATE` on edges or assignees, so a row is inserted or deleted, never repointed. The domain layer detects cycles before the insert, and the insert takes a transaction-level lock per organization (`pg_advisory_xact_lock`) so two concurrent inserts cannot close a cycle between them. Errors say which rule failed (`self_dependency`, `duplicate_dependency`, `would_create_cycle`).
4. **Completing a checkpoint does not hide its unresolved dependencies**, and the list shows them.
5. **Event types:** `checkpoint.created`, `checkpoint.updated`, `checkpoint.completed`, `checkpoint.reopened`, `dependency.added`, `dependency.removed`.

## Decisions made by the owner

- **Dependency edges across initiatives** (Dec 2026): an edge may link any two checkpoints of one organization, even in different initiatives. The composite foreign keys keep both ends inside the organization. The dependency API (step 4) and the list view must therefore name the initiative and workstream of the checkpoint at the other end.

## Decisions still open for the owner

Neither of these blocks RG-006: ask once, as one question, when a deployment or a brand is planned.

1. **SMTP provider.** Mailpit serves local and CI, and `SMTP_HOST`, `SMTP_PORT`, and `MAIL_FROM` are already environment settings. Real delivery (Resend, Postmark, Amazon SES, or the owner's own SMTP) needs credentials and TLS settings (`SMTP_USER`, `SMTP_PASSWORD`, secure flag). _Recommended:_ defer.
2. **Brand identity.** The web app ships a neutral, high-contrast token set (`packages/design-system`). Brand name, colors, and logo are the owner's call; keep the neutral tokens until they say otherwise.

## Suggested steps

One branch and one pull request each, in order. Each ends with the full gate from [`WORKFLOW.md`](WORKFLOW.md). A step is not split into parts to keep it small (Hard rule 2); adjacent steps may be sent together to even out the patches.

1. **Done** (`rg-006/db-checkpoints`): the `checkpoints`, `checkpoint_assignees`, and `dependency_edges` tables with row-level security, composite foreign keys, the checks above, and integration tests (`packages/db/src/checkpoints.integration.test.ts`).
2. **Done** (`rg-006/domain-dependencies`): the cycle check as pure code with unit tests (`dependency-rules.ts`), its use in `createDependencyRepository(db).add` under the organization lock, and integration tests with concurrent inserts (`dependencies.integration.test.ts`).
3. `rg-006/api-checkpoints`: create, list, get, and update a checkpoint under a workstream, assignees, and the complete, reopen, and cancel commands, with events, `maskOwner`-style masking of assignees, the matrix, contract, and OpenAPI entries.
4. `rg-006/api-dependencies`: add, list, and remove edges with the useful errors above.
5. `rg-006/web-checkpoints`: the checkpoint screens (list, create, edit, complete and reopen) and the initial dependency list view, each extending the browser flow test. Mark RG-006 done in the backlog and move this file to RG-007 in the last pull request.
