# Relaygrid Development Instructions

## Read first

Before changing this repository, read `docs/agent-context/README.md` and `docs/IMPLEMENTATION_BACKLOG.md`. They record the active milestone, completed work, architecture constraints, validation state, and delivery sequence. Then read `docs/agent-context/NEXT_TASK.md` for the task to build now and `docs/agent-context/WORKFLOW.md` for how to deliver and verify work, including in a sandbox without Docker. Before sending any patch, complete `docs/agent-context/DEFINITION_OF_DONE.md`, including its independent review, and report what you verified and what you did not.

Keep the product model focused on delivery dependencies, readiness, decisions, and risk. Preserve the tenant, domain-boundary, dependency-graph, activity-event, and transactional-outbox invariants in the working context.

## Working rules

- Work in backlog order unless a documented dependency changes.
- Make focused local commits at meaningful milestones. Do not push; the repository owner controls all remote operations.
- Commit authorship: the repository owner is the primary author of every commit. Add Claude only as a secondary author with a `Co-Authored-By:` trailer, and never reset the author to the agent.
- If you cannot push, deliver work as `git format-patch` files; the owner applies them with `git am`. Use one branch and one pull request per backlog step (see `docs/agent-context/README.md`, "How changes ship").
- Prefer small, reviewable steps. Finish and verify one step before starting the next. A step is done only when `docs/agent-context/DEFINITION_OF_DONE.md` is satisfied with evidence; never write that something passes or works without having run it in the current session.
- When a required local tool is unavailable, state the missing tool, why it matters, and the exact verification command. Do not treat recurring temporary downloads as a substitute for a permanent local toolchain.
- Do not weaken CI, skip lockfile validation, or hide an unavailable validation step. Record the follow-up in `docs/agent-context/README.md` instead.
- Update the working context when the milestone, architecture, validation state, or delivery sequence changes.
- Keep docs from going stale: when a backlog item starts or finishes, update its **Status** line, the README "What works today" list, and the "Current status" in `docs/agent-context/README.md` in the same pull request. Link to a fact instead of copying it, and do not hard-code counts such as test totals.
- Keep long-running chats durable: preserve concrete decisions and unfinished validation in the working context before compaction or a handoff.

## Quality gate

For TypeScript changes, run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:coverage`, and `pnpm build`. Keep the CI workflow aligned with those commands plus Docker Compose and process-health checks.
