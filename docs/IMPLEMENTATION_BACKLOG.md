# Relaygrid — Implementation Backlog

> Planning artifact. This backlog intentionally describes **vertical slices**, not a list of folders to create. Each slice should be usable, verified, and documented before the next one begins.

## How to use this backlog

- Work in order unless a dependency is explicitly removed.
- Create one GitHub issue per item before implementation, then link its pull request.
- Keep each pull request focused on a single slice or a coherent subset.
- Update `docs/agent-context/README.md` when a decision or sequence changes.
- Update the **Status** line under an item when it starts or finishes (`Not started`, `In progress`, `Done`), and link its GitHub issue there.
- “Done” means implemented, tested at the appropriate boundary, documented when it changes user/developer behavior, and checked for accessibility/security implications.

## Milestone 0 — Developer foundation

### RG-001: Initialize the monorepo

**Status:** Done (verified in CI)

**Outcome:** A new contributor can install dependencies and run the workspace checks without application behavior being implied.

**Scope**

- Set up pnpm workspaces, Turborepo, shared TypeScript configuration, ESLint, Prettier, and package scripts.
- Create the planned application/package boundaries with minimal, valid entry points only where required by tooling.
- Provide `.env.example` files with variable names and safe placeholder values.
- Add GitHub Actions to run format/lint, type checks, and tests on pull requests.

**Acceptance criteria**

- A clean clone can run one documented bootstrap command and all quality checks.
- CI uses the same scripts contributors use locally.
- No secrets, generated credentials, or environment-specific values are committed.
- Package boundaries do not import application internals across layers.

### RG-002: Add local infrastructure and configuration validation

**Status:** Done (verified in CI)

**Outcome:** Development dependencies are reproducible and application processes fail safely when configuration is incomplete.

**Scope**

- Docker Compose services: PostgreSQL, Redis, Mailpit, and RustFS (S3-compatible object storage).
- Typed environment parsing for web, API, and worker processes.
- Structured logging with a request/event correlation field.
- Health/readiness endpoints for API and worker service checks.

**Acceptance criteria**

- One documented command starts all local dependencies.
- Missing or malformed required configuration fails at startup with actionable errors.
- Health checks do not disclose secrets or tenant data.
- Logs are structured and include correlation IDs where a request/event exists.

## Milestone 1 — Identity and tenant safety

### RG-003: Implement authentication and organization membership

**Status:** Done. The API, database, and tests (`rg-003/db-foundation`, `rg-003/auth-magic-link`, `rg-003/orgs-and-roles`, `rg-003/tenant-isolation-tests`) and the web pages (`rg-003/web-bootstrap`, `rg-003/web-api-access`, `rg-003/web-design-tokens`, `rg-003/web-sign-in`, `rg-003/web-onboarding`) are done. The last criterion, keyboard-accessible sign-in and onboarding pages, is closed by `rg-003/web-browser-flow-test`: a Playwright test in CI follows the Mailpit link, creates an organization, and signs out using only the keyboard, with an automated axe scan of each page in light and dark. Per-step detail is in [`agent-context/NEXT_TASK.md`](agent-context/NEXT_TASK.md).

**Outcome:** Users can authenticate and belong to an organization with an explicit role.

**Scope**

- Better Auth configuration with magic-link sign-in; defer passkey UI until the basics are proven.
- Users, organizations, memberships, sessions, and migration workflow.
- Roles: `owner`, `operator`, `contributor`, and `viewer`.
- Request context that resolves the current authenticated member and organization.

**Suggested pull requests** (one branch each, merged in order; design notes in [`DATA_MODEL.md`](DATA_MODEL.md) and [`TENANT_ISOLATION.md`](TENANT_ISOLATION.md))

1. `rg-003/db-foundation`: Drizzle setup in `packages/db`, first migration (users, organizations, memberships), migration scripts, PostgreSQL service in CI for integration tests, and a real `/health/ready` database check.
2. `rg-003/auth-magic-link`: Better Auth with magic-link sign-in, delivered through Mailpit locally, plus sessions and a protected-route hook.
3. `rg-003/orgs-and-roles`: organization creation, memberships with the four roles, and the request context that resolves the current member and organization.
4. `rg-003/tenant-isolation-tests`: a shared cross-tenant test harness and role-check integration tests that cover every acceptance criterion below.

The open questions in `TENANT_ISOLATION.md` are settled in [ADR 0004](adr/0004-use-postgresql-row-level-security-as-defense-in-depth.md) (row-level security), [ADR 0005](adr/0005-select-active-organization-from-url-path.md) (active organization), and [ADR 0006](adr/0006-hard-delete-delivery-records.md) (deletion).

**Acceptance criteria**

- An unauthenticated request cannot access app data.
- A member cannot access another organization’s records by changing a URL, query, body, or identifier.
- Role checks have integration coverage for at least one allowed and one denied action.
- Authentication and onboarding paths are keyboard accessible.

### RG-004: Establish database and API conventions

**Status:** Done. Step 1 (`rg-004/error-envelope`): standard error body, request validation, and cursor pagination ([ADR 0007](adr/0007-standard-api-error-body-and-cursor-pagination.md)). Step 2: the outbox table, its row-level security and privileges, and the `withOutbox` helper ([ADR 0008](adr/0008-outbox-table-relay-access-and-retention.md)), plus the worker's Redis connection, its readiness check, and integration tests against real Redis. Step 3: the shared zod schemas in `@relaygrid/contracts` (checked against real responses), and the OpenAPI 3.1 document generated from them into `packages/contracts/openapi/v1.json`, which CI regenerates and compares (`pnpm openapi:check`).

**Outcome:** New features follow one secure, testable pattern.

**Scope**

- Drizzle schema/migration conventions and repository interfaces.
- Zod request/response schemas plus versioned OpenAPI generation.
- Standard API error envelope and cursor-pagination convention.
- Transaction helper and outbox-event persistence pattern.

**Acceptance criteria**

- A representative protected endpoint validates input, enforces tenant scope, and emits documented errors.
- API contracts are generated/validated in CI.
- A transaction can persist a domain mutation and its outbox event atomically.
- Integration tests run against real local PostgreSQL and Redis services.

## Milestone 2 — Core delivery model

### RG-005: Create initiatives and workstreams

**Status:** Done. Built in the steps recorded in git history: the tables (`initiatives`, `workstreams`, `activity_events`, with row-level security), the API (initiatives, workstreams, and the activity feed for owners and operators, with the rule that members do not see each other's assigned work), and the web screens (the initiative list, create, and the initiative page with its edit form; the workstreams of an initiative, with a create page and a page for each). Not part of RG-005: deleting initiatives or workstreams ([ADR 0006](adr/0006-hard-delete-delivery-records.md)) and a screen for the activity feed (the API exists).

**Outcome:** An authorized member can create and browse delivery initiatives.

**Scope**

- Initiatives, workstreams, basic status, dates, ownership, and organization-scoped lists.
- Audit-friendly activity events for creation and updates.
- Accessible create/edit/list screens.

**Acceptance criteria**

- Data is scoped to the active organization.
- Validation prevents invalid dates/statuses and shows clear form errors.
- Creation yields an observable activity event.
- Responsive list and form flows work by keyboard and on narrow viewports.

### RG-006: Add checkpoints and dependencies

**Status:** Done. The tables (checkpoints, assignees, dependency edges, with row-level security), the rules that refuse a self, duplicate, or cycle-closing edge, the checkpoint and dependency APIs, and the web screens (the checkpoints of a workstream, a create page, and a page for each with its status commands, edit form, and dependency list). The checkpoint page also adds and removes dependencies. Not part of RG-006: deleting a checkpoint ([ADR 0006](adr/0006-hard-delete-delivery-records.md)), and a graph view (RG-008).

**Outcome:** Teams can express meaningful delivery commitments and blockers.

**Scope**

- Checkpoints, assignees, statuses, dates, and directed dependency edges.
- Cycle detection before a dependency is accepted.
- Explicit completion/reopen commands with domain events.
- Initial dependency list view before graph visualization.

**Acceptance criteria**

- Self-dependencies, duplicate edges, and cycles are rejected with useful errors.
- Completing a checkpoint does not automatically hide unresolved dependencies.
- Only authorized members can mutate delivery data.
- Dependency logic has domain unit tests and database integration tests.

### RG-007: Add readiness checks and decisions

**Status:** Done. Step 1 (`rg-007/db-readiness`): the `readiness_checks` and `decision_records` tables with row-level security, composite foreign keys, and integration tests. Step 2 (`rg-007/api-readiness`): the routes to create, list, read, change, delete, and command both, with owners masked and events written. Step 3 (`rg-007/domain-summary`): the readiness and risk rules in `packages/domain` and the two summary routes. Step 4 (`rg-007/web-readiness`): the screens for checks, decisions, and summaries, with the browser flow test extended. The agreed follow-up (`rg-007/check-evidence`) records the tested version and a note with each result. A second (`rg-007/review-history`) makes each result accountable: a required version, a review history naming reviewers by role, and contributors recording results on checks they own.

**Outcome:** A milestone’s readiness is visible and explainable.

**Scope**

- Readiness checks with owners and outcomes.
- Decision records with state, owner, and due date.
- Deterministic initial risk/readiness summarization rules.
- Clear explanations of why something is blocked or at risk.

**Acceptance criteria**

- The UI identifies the source records that contribute to a risk/readiness status.
- A decision or readiness check update writes an activity event and outbox event.
- Risk labels never imply an opaque AI prediction.
- Summary calculations have focused tests for normal and edge cases.

## Milestone 3 — The core user experience

### RG-008: Build the delivery map and timeline

**Status:** Done. Step 1 (`rg-008/api-map`): one read of an initiative's checkpoints, dependencies, dates, and readiness levels, capped for large initiatives, with assignees masked. Step 2 (`rg-008/web-map-list`): the keyboard-accessible list view, with workstream, assignee, status, and readiness filters kept in the address. Step 3 (`rg-008/web-timeline`): a dependency diagram and a timeline by due date on the same data and filters, and a first performance figure (recorded in [`agent-context/README.md`](agent-context/README.md)). Large initiatives are bounded by the API's cap, which the screen states, and each view shows 100 at a time (`?show=`), most severe first.

**Outcome:** Users can understand the initiative’s critical relationships at a glance.

**Scope**

- Delivery-map visualization and a timeline view powered by the core model.
- Filters for workstream, owner, status, and risk.
- Keyboard-accessible non-canvas alternative (for example, structured dependency list/table).
- Progressive loading and sensible behavior for large initiatives.

**Acceptance criteria**

- A user can find blockers and navigate to the related source record.
- The map is not the only way to access or act on information.
- Filter state is shareable or persistable by a documented approach.
- Initial performance is measured before feature expansion.

### RG-009: Add personal next actions and notifications

**Status:** Done. Step 1 (`rg-009/api-next-actions`): one read of the member's own open work, ordered by fixed rules, each item saying why it is there. Step 2 (`rg-009/web-next-actions`): the screen for it at `/orgs/{slug}/next-actions`. Step 3 (`rg-009/outbox-relay`): the worker claims outbox events and records in-app notifications, once per event and member. Step 4 (`rg-009/inbox`): a member reads them at `/orgs/{slug}/notifications`, marks them read, and turns any of the three reasons off. Step 5 (`rg-009/email`): a member can have them emailed too, off until they turn it on; the worker sends each once and retries for a day while the mail server is down. Step 6 (`rg-009/live-updates`): open pages reload their data when a server-sent stream says something changed. Added later (`rg-009/work-taken-notices`): a member is told, in the app only, when work is taken from them.

**Outcome:** Contributors know what needs their attention next.

**Scope**

- A prioritised personal queue using deterministic rules.
- In-app notification inbox and email reminders via the outbox/worker flow.
- SSE updates for activity and changed risk/readiness state.
- Notification preferences with safe defaults.

**Acceptance criteria**

- A notification is delivered at most once for the same event/delivery target, even with worker retries.
- SSE reconnects safely and clients can recover from missed updates.
- Users can inspect why an item appears in their queue.
- Email templates have plain-text alternatives and do not expose unauthorized data.

## Milestone 4 — Attachments, quality, and release readiness

### RG-010: Add secure attachments and production safeguards

**Status:** In progress. Step 1 (`rg-010/attachments-api`): attachment records and the upload, download, and delete API are done. Step 2 (`rg-010/attachment-screens`): attach, download, and delete on the checkpoint page. Step 3 (`rg-010/observability`): error reports and traces, off until configured. Step 4 (`rg-010/operations`): deployment, rollback, migration, backup, recovery, and incident basics in [`OPERATIONS.md`](OPERATIONS.md); nothing is deployed yet. Step 5 (`rg-010/upload-scanning`): uploads are scanned with ClamAV before they can be listed or downloaded ([ADR 0010](adr/0010-scan-uploads-with-clamav.md)). Step 6 (`rg-010/production-gaps`): mail login over TLS, a sign-in limit that counts each client, and an API that finishes requests before it stops. Step 7 (`rg-010/scan-in-worker`): the worker scans uploads, and a file shows as being checked to its uploader until it passes ([ADR 0011](adr/0011-scan-uploads-in-the-worker.md)). Step 8 (`rg-010/request-log-routes`): a request line in the log names the route, not the path. Step 9 (`rg-010/release-review-journeys`): the browser journeys in CI include a team with a contributor and a viewer. Step 10 (`rg-010/release-review-security`): an independent security review of invitations, members, and the organization list; two fixes, the rest listed in the README's open follow-ups. Step 11 (`rg-010/release-review-accessibility`): focus, target sizes, and page titles fixed; the owner's screen-reader check is left.

**Outcome:** Teams can safely attach supporting material and deploy a dependable MVP.

**Scope**

- Presigned direct uploads, metadata records, authorization checks, and file-size/type policy.
- Error tracking, traces at service boundaries, backups/recovery plan, and deployment documentation.
- Critical Playwright flows, security review, accessibility pass, and production environment configuration.

**Acceptance criteria**

- Files are never uploaded through long-lived API process memory.
- Download access is tenant-scoped and time-limited.
- Critical user journeys pass in CI.
- Deployment/rollback, migration, and incident-response basics are documented.

### RG-011: Invite and manage members

**Status:** Done, ahead of RG-010's security review and accessibility pass, which are to cover it. Step 1 (`rg-011/invitations`): owners and operators invite by email and withdraw, and the invitee accepts ([ADR 0012](adr/0012-invitations-by-email.md)). Step 2 (`rg-011/members`): role changes, removal, and leaving. Step 3 (`rg-011/former-member-names`): owners and operators see former members by name, marked as former. Step 4 (`rg-011/organization-list`): the web app lists a person's organizations.

**Outcome:** A team can join an organization, and its owners and operators control who is in it and in which role.

**Scope**

- Invitations by email with a role, which can be withdrawn.
- Accepting an invitation, changing a role, and removing a member.
- A screen for members and invitations.

**Acceptance criteria**

- Owners invite with any role, change roles, and remove members. Operators invite and remove only contributors and viewers, and switch them between those two roles.
- An organization always keeps at least one owner, also when two changes happen at the same moment.
- An invitation works once, only for the address it was sent to, and expires after 7 days.
- A removed member loses access at once, and history still shows who did what.

## Explicitly deferred from the MVP

- Generic real-time chat and embedded code editing
- Billing, SSO/SAML, SCIM, and API keys
- External-system synchronization (begin with references/links)
- AI-generated risk predictions or briefs
- Native mobile apps and offline synchronization

Revisit deferred work only after the core delivery loop has real usage feedback.
