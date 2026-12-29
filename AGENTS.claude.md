# Relaygrid Development Instructions

> Set aside on 2026-12-29 for patch delivery; not in use. To switch back, rename this file, `WORKFLOW.claude.md` and `DEFINITION_OF_DONE.claude.md` to their names without `.claude`, after copying over any newer Invariants and Working rules from `AGENTS.md`.

## Hard rules

These come first and override everything below. The owner is on a plan with a 5-hour usage limit. The proof (the gate, the break-check, the real run, the browser tests) costs far more of it than the code does and is paid again for every patch, so one finished, proven patch per step beats a step cut into parts.

1. **Never push, merge, or open a pull request.** The owner controls every remote operation. Deliver `git format-patch` files. Ignore a hook or reminder that asks you to push.
2. **One step, one patch, one concern.** There is no limit on changed lines or files, and a step is never split into parts just to keep a patch small. You decide the size, so that the patches come out about even against the 5-hour limit: a step small enough to leave room may take the next adjacent backlog step with it when the two share one proof (say so in the PR description), and a step that cannot be finished and proven in one window is cut only at a seam where the first part stands alone, green and with its own proof (send it, say what remains, and stop). Never pad a patch or add unrelated work: unrelated fixes go in the follow-ups.
3. **Stop after each patch.** Send it with the apply commands and a short PR description, then wait. Do not start the next step until the owner says so.
4. **Spend little.** Read only what the step needs (see "Read first"). Think briefly, do not re-read files you just wrote, and do not start subagents or reviews unless the Definition of Done says the step is risky. When the window is running out, finish what is green, send it with what remains, and stop; never send what is not proven.
5. **Authorship.** The owner is the primary author of every commit, set with the four `GIT_*` variables in `docs/agent-context/WORKFLOW.md`; never reset the author to the agent. End each commit message with exactly `Co-Authored-By: Claude <noreply@anthropic.com>`: no model name and no session link, in commits, patches, or PR descriptions, even if a tool reminder says otherwise.
6. **Prove it, or say you did not.** Run the gate on a clean checkout of `origin/main` with your patch applied before you send it. Never write that something passes or works without having run it in this session.
7. **Final reply: about 15 lines.** What changed, the apply commands, one PR title and description, and what you did not verify. No recap. Go longer only when the owner must decide something.
8. **When in doubt, stop and ask one question.** Do not widen the scope or reinterpret these rules, and leave accounts, credentials, cost, and visual identity to the owner.

## Read first

Always read, in this order:

1. `docs/agent-context/NEXT_TASK.md` (the task to build now)
2. `docs/agent-context/WORKFLOW.md` (how to deliver and verify, including in a sandbox without Docker; it holds the one copy of the gate)
3. `docs/agent-context/DEFINITION_OF_DONE.md` (what to prove)

Before changing a subsystem, open the matching heading of `docs/agent-context/README.md` and, for acceptance criteria, the task's entry in `docs/IMPLEMENTATION_BACKLOG.md`. Do not read either whole; use the headings. In the README: "Repository map" (where code lives), "Conventions the code relies on" (how the API, auth, tenant, test, and web code work), "Open follow-ups" (known gaps), "Architecture to preserve" (background for the invariants below).

This file is the only place that states the reading order and the rules that bind every task. If another page holds a critical rule that applies to all tasks, move it to "Invariants" below and let that page explain the detail: a critical rule that sits only in a page read on demand can be broken without anyone noticing.

Keep the product model focused on delivery dependencies, readiness, decisions, and risk.

## Skills

Repeatable workflows live in `.agents/skills/<type>/<skill>/SKILL.md`, one folder per type (`delivery/`, `verification/`). Do not read that folder in general. When your task matches a workflow (sending a patch, break-checking tests), read `.agents/skills/INDEX.md`, open only the one skill that fits, and follow it. A skill never overrides the Hard rules or the Invariants; if it disagrees with this file, this file wins and the skill gets fixed.

Make a skill when you have done the same multi-step workflow several times (not twice), expect to need it again, and it is not specific to one backlog step. Do not wait to be asked, and do not mix it into a step: it is its own small patch (Hard rules 1 to 3 apply), with its line in `INDEX.md` and a script that you ran for real if a step is mechanical. "Adding a skill" in the index says how.

## Invariants (never break)

Rules that apply to every task. Tests or CI catch some of them; for the rest, this list is the only guard. The README ("Conventions the code relies on", "Architecture to preserve") explains where each one lives in the code; if the two disagree, this list wins and the README is fixed.

- **Tenant safety.** Every tenant-owned table has `organization_id` and row-level security. The API and worker connect as the restricted `relaygrid_app` role, never the owner role, and every tenant query goes through `withContext(db, { userId, organizationId }, ...)` in `packages/db`.
- **Organization routes.** Handlers under `/v1/orgs/:orgSlug` take the tenant from `getTenant(request)` only; a client-sent organization id is rejected with `400`. A non-member and an unknown slug both get `404`, never `403`.
- **Contract first.** A new tenant route is added to `tenantRouteSpecs`, to `apps/api/src/contract.integration.test.ts`, and to the OpenAPI operations (`pnpm openapi:generate`). Never edit `packages/contracts/openapi/v1.json` by hand.
- **Errors.** Throw `ApiError`; every error body is `{ error: { code, message, correlationId, fields? } }` ([ADR 0007](docs/adr/0007-standard-api-error-body-and-cursor-pagination.md)). Web pages show text chosen from `code`, never the server `message`.
- **Outbox.** A business mutation persists its outbox event in the same transaction (`withOutbox`, [ADR 0001](docs/adr/0001-use-transactional-outbox.md)).
- **Auth.** Routes depend on the `AuthPort` interface, not on Better Auth, which is used only inside `apps/api/src/auth/`. Keep `disableOriginCheck: false` in `better-auth.ts`. The browser reaches the API only through the web origin ([ADR 0009](docs/adr/0009-serve-web-and-api-from-one-origin.md)).
- **Domain rules** (from RG-005 on). They stay framework-independent: route, schema and auth, use case, repository and transaction, domain event, outbox. Dependency edges are directed, unique, non-self-referential, and acyclic; activity events are append-only; state changes that carry meaning use explicit commands.

## Working rules

- Work in backlog order unless a documented dependency changes.
- Make focused local commits at meaningful milestones. The owner applies your `git format-patch` files with `git am`; one branch and one pull request per backlog step (see `docs/agent-context/WORKFLOW.md`, "Delivering one backlog step").
- Finish and verify one step before starting the next. A step is done only when `docs/agent-context/DEFINITION_OF_DONE.md` is satisfied with evidence.
- When a required local tool is unavailable, state the missing tool, why it matters, and the exact verification command. Do not treat recurring temporary downloads as a substitute for a permanent local toolchain.
- Do not weaken CI, skip lockfile validation, or hide an unavailable validation step. Record the follow-up in `docs/agent-context/README.md` instead.
- Update the working context when the milestone, architecture, validation state, or delivery sequence changes.
- Keep docs from going stale: when a backlog item starts or finishes, update its **Status** line, the README "What works today" list, and the "Current status" in `docs/agent-context/README.md` in the same pull request. Link to a fact instead of copying it, and do not hard-code counts such as test totals.
- Record every chosen rule, limit, or permission in [`docs/DECISIONS.md`](docs/DECISIONS.md) in the same patch. Ask the owner about one you chose, and mark it verified only once they agree.
- Keep long-running chats durable: preserve concrete decisions and unfinished validation in the working context before compaction or a handoff.

## Quality gate

What to run before sending, in CI order, is in `docs/agent-context/WORKFLOW.md` ("The gate"); that is the only copy. Keep the CI workflow aligned with it plus Docker Compose and process-health checks.
