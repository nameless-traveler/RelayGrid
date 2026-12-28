---
name: clean-gate
description: Run the gate from WORKFLOW.md on a clean checkout of origin/main with your patch applied, then stop everything it started. Use before you send a patch (Hard rule 6). Not for quick checks while you work; run the single command for those.
---

# Clean gate

For patch delivery in a disposable sandbox only. Do not run it on the owner's machine: there, CI on the pull request is the clean checkout.

A gate that passes in your working tree can still fail on a clean checkout (a file you forgot to add, a stale build). This runs the gate where that shows. The list of commands is [`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md), "The gate"; the script reads it from there, so change it there, one command per line.

1. Commit as the owner and make the patch: `git format-patch -1 HEAD -o <scratch>` (the author rules are in `WORKFLOW.md`).
2. From the repository root, with a shell timeout of 10 minutes (the gate takes about 4 to 6):

   ```bash
   .agents/skills/delivery/clean-gate/scripts/clean-gate.sh <scratch>/0001-*.patch
   ```

   It fetches `origin/main`, adds a throwaway worktree, applies the patch(es), runs `pnpm install --frozen-lockfile` and each gate line, starts PostgreSQL and Redis only for the integration line, checks the runtime role can still log in, then stops what it started, removes the worktree and lists any port still open.

3. It prints one line per step with the test totals, or the last 40 lines of the failing step and `GATE FAILED at: ...`. Fix it on your branch, make a new patch, run it again. Full logs are in the folder it names.

It does not run the break check or a real run, and it cannot run what only CI has (PostgreSQL 18, Docker Compose). Say that in "Not verified" only if CI does not cover it.
