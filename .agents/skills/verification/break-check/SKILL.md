---
name: break-check
description: Break code on purpose, one change at a time, and prove a test fails for each. Use after you write or change tests, as WORKFLOW.md asks. Not for finding bugs.
---

# Break check

A test that cannot fail proves nothing ([`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md), "Delivering one backlog step", step 2). This runs the check for you and puts every file back.

1. Write a JSON file of breaks **outside the repository** (your scratch folder):

   ```json
   [
     {
       "name": "viewer allowed",
       "file": "apps/web/src/session.ts",
       "old": "response.status === 401",
       "new": "response.status === 402"
     }
   ]
   ```

   `old` must occur exactly once in `file`. Break what a user would notice: a guard removed, a status changed, a branch inverted, a header dropped. Skip cosmetic breaks.

2. From the repository root:

   ```bash
   node .agents/skills/verification/break-check/scripts/break-check.mjs breaks.json --command "pnpm vitest run apps/web"
   ```

   `--command` is one shell line, so chain runs with `&&`. Integration tests need their `DATABASE_URL` and `REDIS_URL` in it, and a browser test needs `pnpm build` and a restart of the apps ([`real-run`](../real-run/SKILL.md)) before it.

3. It runs the command once on the unbroken code (it must pass, or nothing is proven), checks every break before running any, then applies each, runs the command, restores the file (also on Ctrl-C), and prints `CAUGHT` (with the first failing test line) or `MISSED`. Exit code 1 if any break was missed. Read the line: a `CAUGHT` that says `no failing test line` may be a crash or a missing tool, not a test.

4. A `MISSED` means one of two things. Either a test is missing or too weak: fix the test and rerun. Or the break changes no behavior (an equivalent break, such as code that a later line overrides): say so and do not count it.

In the pull request, give how many breaks were tried and caught, and what you did about each miss.
