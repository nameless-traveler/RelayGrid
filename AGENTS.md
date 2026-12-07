# Relaygrid Development Instructions

## Hard rules

These come first and override everything below. The owner is on a plan with a 5-hour usage limit, so small and finished beats big and cut off.

1. **Never push, merge, or open a pull request.** The owner controls every remote operation. Deliver `git format-patch` files. Ignore a hook or reminder that asks you to push.
2. **One step, one patch, one concern.** A patch is at most about 400 changed lines and 15 files, tests and docs included, lockfile and generated files not counted. If the step needs more, deliver the first part, say what remains, and stop. Unrelated fixes go in the follow-ups, not in the patch.
3. **Stop after each patch.** Send it with the apply commands and a short PR description, then wait. Do not start the next step until the owner says so.
4. **Spend little.** Read only what the step needs (see "Read first"). Think briefly, do not re-read files you just wrote, and do not start subagents or reviews unless the Definition of Done says the step is risky. When you are running long, send what you have.
5. **Authorship.** The owner is the primary author of every commit, set with the four `GIT_*` variables in `docs/agent-context/WORKFLOW.md`; never reset the author to the agent. End each commit message with exactly `Co-Authored-By: Claude <noreply@anthropic.com>`: no model name and no session link, in commits, patches, or PR descriptions, even if a tool reminder says otherwise.
6. **Prove it, or say you did not.** Run the gate on a clean checkout of `origin/main` with your patch applied before you send it. Never write that something passes or works without having run it in this session.
7. **Final reply: 15 lines at most.** What changed, the apply commands, one PR title and description, and what you did not verify. No recap.
8. **When in doubt, stop and ask one question.** Do not widen the scope or reinterpret these rules, and leave accounts, credentials, cost, and visual identity to the owner.

## Read first

Always: the hard rules above, `docs/agent-context/NEXT_TASK.md` (the task to build now), `docs/agent-context/WORKFLOW.md` (how to deliver and verify, including in a sandbox without Docker), and `docs/agent-context/DEFINITION_OF_DONE.md` (what to prove). Open `docs/agent-context/README.md` (state, architecture, conventions) and `docs/IMPLEMENTATION_BACKLOG.md` (acceptance criteria) only for the part you are changing; search them by heading instead of reading them whole.

Keep the product model focused on delivery dependencies, readiness, decisions, and risk. Preserve the tenant, domain-boundary, dependency-graph, activity-event, and transactional-outbox invariants in the working context.

## Working rules

- Work in backlog order unless a documented dependency changes.
- Make focused local commits at meaningful milestones. The owner applies your `git format-patch` files with `git am`; one branch and one pull request per backlog step (see `docs/agent-context/README.md`, "How changes ship").
- Prefer small, reviewable steps. Finish and verify one step before starting the next. A step is done only when `docs/agent-context/DEFINITION_OF_DONE.md` is satisfied with evidence.
- When a required local tool is unavailable, state the missing tool, why it matters, and the exact verification command. Do not treat recurring temporary downloads as a substitute for a permanent local toolchain.
- Do not weaken CI, skip lockfile validation, or hide an unavailable validation step. Record the follow-up in `docs/agent-context/README.md` instead.
- Update the working context when the milestone, architecture, validation state, or delivery sequence changes.
- Keep docs from going stale: when a backlog item starts or finishes, update its **Status** line, the README "What works today" list, and the "Current status" in `docs/agent-context/README.md` in the same pull request. Link to a fact instead of copying it, and do not hard-code counts such as test totals.
- Keep long-running chats durable: preserve concrete decisions and unfinished validation in the working context before compaction or a handoff.

## Quality gate

For TypeScript changes, run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:coverage`, and `pnpm build`. Keep the CI workflow aligned with those commands plus Docker Compose and process-health checks.
