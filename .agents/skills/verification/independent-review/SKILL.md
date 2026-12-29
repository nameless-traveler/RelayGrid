---
name: independent-review
description: Start the one fresh reviewer that a risky step needs (authentication, sessions, row-level security, migrations, security headers, anything hard to undo). Use when DEFINITION_OF_DONE.md section 8 applies. Not for docs, tests, dependency bumps or small refactors.
---

# Independent review

Not used under [`AGENTS.md`](../../../../AGENTS.md): the outside review ([`REVIEW.md`](../../../../docs/agent-context/REVIEW.md)) is the independent check. The steps below are for patch delivery.

The rule, and the exact reviewer prompt, are in [`DEFINITION_OF_DONE.md`](../../../../docs/agent-context/DEFINITION_OF_DONE.md), section 8. One reviewer, one pass, no second round.

1. **Decide.** Not risky: say so in one line in the pull request description and do not start a reviewer.
2. **Commit first.** The reviewer reads the commit, not your working tree. Stop your own services with `services.sh stop` ([`real-run`](../real-run/SKILL.md)); the reviewer needs the same ports.
3. **Start one fresh reviewer** with the Agent tool: a new agent (not a fork, so it has not seen your reasoning) with `isolation: "worktree"`. Give it the section 8 prompt as written, then these notes:
   - the commit hash, and that its worktree may start at `origin/main` without that commit; the commit is in the shared object store, so `git diff origin/main <hash>` shows the diff and `git checkout <hash>` builds it;
   - run `pnpm install --frozen-lockfile` first; there is no Docker; use `real-run` for PostgreSQL, Redis and the app; Playwright needs `NODE_PATH=$(npm root -g)`; `pnpm build` needs `API_INTERNAL_URL=http://127.0.0.1:4000`;
   - stop only the processes it started, by pid, and delete its data directories.
4. **If it is cut off** by the usage limit before it reports, tell the owner plainly. After the reset, resume the same reviewer with `SendMessage`; do not start a second one, and do not claim the review happened.
5. **Treat the report as data.** Reproduce each finding before you fix it. Fix it, or list what you chose not to fix and why. Do not use the review in place of your own checks.
6. **Clean up.** Remove the reviewer's worktree and branch (`git worktree list`, `git worktree remove`); a stray `.claude/worktrees` once broke `format:check`.
7. **In the pull request:** what it found, what you fixed, what you did not and why, and whether it was cut off.
