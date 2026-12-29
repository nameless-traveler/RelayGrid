# Reviewing a pull request

For the outside reviewer. The reviewer judges; it does not edit, push, or merge. The building agent fixes.

## What the owner brings

The pull request number or link, and whether CI is green.

## What the reviewer checks

1. The diff matches the step in [`NEXT_TASK.md`](NEXT_TASK.md), with one feature and nothing unrelated. More than one needs a reason in the description ([`AGENTS.md`](../../AGENTS.md), rule 2).
2. The invariants in [`AGENTS.md`](../../AGENTS.md), above all tenant safety and member privacy.
3. The description's evidence against [`DEFINITION_OF_DONE.md`](DEFINITION_OF_DONE.md): commands with results, breaks tried, failure paths, what was not verified.
4. New tests can fail for the reason they claim.
5. Risky changes get a closer look: try to break them, not only read them.
6. New rules, limits, or permissions have a row in [`DECISIONS.md`](../DECISIONS.md).

## The verdict

One of: **merge**, **fix first** (numbered findings, worst first, each with the file and what goes wrong), or **owner decides** (one question with a recommendation). A second pass looks only at the fixes.
