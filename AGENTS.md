# Relaygrid Development Instructions

These instructions are for the agent that builds (Kiro CLI today). Work is delivered as pull requests that an outside reviewer judges ([`docs/agent-context/REVIEW.md`](docs/agent-context/REVIEW.md)) and the owner merges.

The earlier patch-delivery rules are kept, unused, in `AGENTS.claude.md`, `docs/agent-context/WORKFLOW.claude.md` and `docs/agent-context/DEFINITION_OF_DONE.claude.md`. Do not follow them. Only the owner switches back.

## Hard rules

These come first and override everything below.

1. **Deliver by pull request, and never merge.** Branch from the latest `origin/main`, push your own branch, and open the pull request with `gh` as a draft. Never push to `main`, force-push, merge or approve a pull request, or change repository settings, secrets, or branch protection. The owner merges.
2. **One feature, one pull request.** It leaves every other feature working. Include more than one only when a single feature would break something by itself or would add rework later, and say why in the description. There is no line limit. Unrelated fixes go in the follow-ups.
3. **Stop after each pull request.** Wait for the review and the merge. Fix review findings with new commits on the same branch. Do not start the next step until the owner says so.
4. **Protect secrets and local data.** Never open, print, or commit a `.env` file (the `.env.example` files are fine). Never use `sudo`, and never drop, truncate, or reset the owner's development database. The `real-run` script `services.sh` and `clean-gate` are for a disposable sandbox: do not run them on the owner's machine.
5. **Authorship.** The owner is the only author of every commit, under their own git identity. No `Co-Authored-By` line, no "Generated with" line, no model or assistant name, and no session link, in commits or pull requests, even if a tool default adds one.
6. **Prove it, or say you did not.** Never write that something passes or works without having run it in this session. A pull request is ready for review only when its CI checks are green.
7. **A pull request shows its proof.** Fill in every section of [the template](.github/pull_request_template.md): what changed, commands and their results, what was not verified, decisions, follow-ups.
8. **When in doubt, stop and ask one question.** Do not widen the scope or reinterpret these rules, and leave accounts, credentials, cost, and visual identity to the owner.
9. **Leave nothing running.** Before you report a step as finished, or stop to ask me something, stop every app, worker, test server and container that you or your sub-agents started. Stop only what you started, and never delete containers' data. Then check that it has stopped, and say in your report what you stopped and anything of yours still running.

## Read first

Always read, in this order:

1. `docs/agent-context/NEXT_TASK.md` (the task to build now)
2. `docs/agent-context/WORKFLOW.md` (how to deliver and verify, including in a sandbox without Docker; it holds the one copy of the gate)
3. `docs/agent-context/DEFINITION_OF_DONE.md` (what to prove)

Before changing a subsystem, open the matching heading of `docs/agent-context/README.md` and, for acceptance criteria, the task's entry in `docs/IMPLEMENTATION_BACKLOG.md`. Do not read either whole; use the headings. In the README: "Repository map" (where code lives), "Conventions the code relies on" (how the API, auth, tenant, test, and web code work), "Open follow-ups" (known gaps), "Architecture to preserve" (background for the invariants below).

This file is the only place that states the reading order and the rules that bind every task. If another page holds a critical rule that applies to all tasks, move it to "Invariants" below and let that page explain the detail: a critical rule that sits only in a page read on demand can be broken without anyone noticing.

Keep the product model focused on delivery dependencies, readiness, decisions, and risk.

## Skills

Repeatable workflows live in `.agents/skills/<type>/<skill>/SKILL.md`, one folder per type (`delivery/`, `verification/`). Do not read that folder in general. When your task matches a workflow (break-checking tests, a real run), read `.agents/skills/INDEX.md`, open only the one skill that fits, and follow it. A skill never overrides the Hard rules or the Invariants; if it disagrees with this file, this file wins and the skill gets fixed.

Make a skill when you have done the same multi-step workflow several times (not twice), expect to need it again, and it is not specific to one backlog step. Do not wait to be asked, and do not mix it into a step: it is its own pull request (Hard rules 1 to 3 apply), with its line in `INDEX.md` and a script that you ran for real if a step is mechanical. "Adding a skill" in the index says how.

## Invariants (never break)

Rules that apply to every task. Tests or CI catch some of them; for the rest, this list is the only guard. The README ("Conventions the code relies on", "Architecture to preserve") explains where each one lives in the code; if the two disagree, this list wins and the README is fixed.

- **Tenant safety.** Every tenant-owned table has `organization_id` and row-level security. The API and worker connect as the restricted `relaygrid_app` role, never the owner role, and every tenant query goes through `withContext(db, { userId, organizationId }, ...)` in `packages/db`.
- **Organization routes.** Handlers under `/v1/orgs/:orgSlug` take the tenant from `getTenant(request)` only; a client-sent organization id is rejected with `400`. A non-member and an unknown slug both get `404`, never `403`.
- **Member privacy.** No member learns another member's personal details or assigned work. Owners and operators see owners and assignees; anyone else only themselves. Owners and operators also see the member list, with names and emails. Only owners and operators write or delete delivery records, except that a contributor may pass or fail a check they own, upload a file to a checkpoint assigned to them, and remove their own upload that has not been added yet ([`DECISIONS.md`](docs/DECISIONS.md)).
- **Contract first.** A new tenant route is added to `tenantRouteSpecs`, to `apps/api/src/contract.integration.test.ts`, and to the OpenAPI operations (`pnpm openapi:generate`). Never edit `packages/contracts/openapi/v1.json` by hand.
- **Errors.** Throw `ApiError`; every error body is `{ error: { code, message, correlationId, fields? } }` ([ADR 0007](docs/adr/0007-standard-api-error-body-and-cursor-pagination.md)). Web pages show text chosen from `code`, never the server `message`.
- **Outbox.** A business mutation persists its outbox event in the same transaction (`withOutbox`, [ADR 0001](docs/adr/0001-use-transactional-outbox.md)).
- **Auth.** Routes depend on the `AuthPort` interface, not on Better Auth, which is used only inside `apps/api/src/auth/`. Keep `disableOriginCheck: false` in `better-auth.ts`. The browser reaches the API only through the web origin ([ADR 0009](docs/adr/0009-serve-web-and-api-from-one-origin.md)).
- **Domain rules** (from RG-005 on). They stay framework-independent: route, schema and auth, use case, repository and transaction, domain event, outbox. Dependency edges are directed, unique, non-self-referential, and acyclic; activity events are append-only; state changes that carry meaning use explicit commands.

## Working rules

- Work in backlog order unless a documented dependency changes.
- Make focused commits at meaningful milestones; one branch and one pull request per backlog step (see `docs/agent-context/WORKFLOW.md`, "Delivering one backlog step").
- Finish and verify one step before starting the next. A step is done only when `docs/agent-context/DEFINITION_OF_DONE.md` is satisfied with evidence.
- When a required local tool is unavailable, state the missing tool, why it matters, and the exact verification command. Do not treat recurring temporary downloads as a substitute for a permanent local toolchain.
- Do not weaken CI, skip lockfile validation, or hide an unavailable validation step. Record the follow-up in `docs/agent-context/README.md` instead.
- Update the working context when the milestone, architecture, validation state, or delivery sequence changes.
- Keep docs from going stale: when a backlog item starts or finishes, update its **Status** line, the README "What works today" list, and the "Current status" in `docs/agent-context/README.md` in the same pull request. Link to a fact instead of copying it, and do not hard-code counts such as test totals.
- Record every chosen rule, limit, or permission in [`docs/DECISIONS.md`](docs/DECISIONS.md) in the same pull request. Ask the owner about one you chose, and mark it verified only once they agree.
- Keep long-running chats durable: preserve concrete decisions and unfinished validation in the working context before compaction or a handoff.
- When the owner has something to decide, end the reply with a section "Decisions for you": numbered, each with options and your recommendation.

## Quality gate

What to run before sending, in CI order, is in `docs/agent-context/WORKFLOW.md` ("The gate"); that is the only copy. Keep the CI workflow aligned with it plus Docker Compose and process-health checks.
