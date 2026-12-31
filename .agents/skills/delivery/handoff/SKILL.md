---
name: handoff
description: Hand the project over to a new session, in one docs-and-skills pull request, so it can continue without this chat. Use when the owner asks for a handoff. Not for the doc updates inside an ordinary step.
---

# Handoff

Start from the latest `main` and change docs and skills only, in one pull request. The hard rules in [`AGENTS.md`](../../../../AGENTS.md) apply; delivery and the gate are in [`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md). No sub-agent: docs need no reviewer. Whatever the owner wrote with the request wins over this page.

## 1. Write only what cannot be worked out

Leave out what the code, `git log`, or a doc already says: no history of finished work, no file lists, no copies. There is no handoff file. Put each thing in its home, and delete what is stale there.

| What                                                                                             | Where, under `docs/`                                              |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Where to start, what waits for the owner's decision, what they asked for later                   | `agent-context/NEXT_TASK.md`                                      |
| How the owner works; traps of their machine, permissions, tests and tools, and how to avoid each | `agent-context/WORKFLOW.md`                                       |
| Known limits, and what has never been verified                                                   | `agent-context/README.md`, "Open follow-ups" and "Never verified" |
| Rules the owner agreed to, or that wait for them                                                 | `DECISIONS.md`                                                    |

Add to `AGENTS.md` only a rule that binds every task.

Before writing, go back through the whole conversation for: requests not done, questions not answered, things put off to "later", what went wrong, and checks or reviews that did not run. An unfinished review or check goes first in `NEXT_TASK.md`, with what it needs (the commits, the rules to hold, where to save the report).

Tick only the decisions the owner agreed to. Never record a check of theirs as done until they say they ran it. If their message is unclear or skips a number, ask in the report.

## 2. Make it smaller, not bigger

Trim "Conventions the code relies on" and "Open follow-ups": drop what is fixed or can be read from the code, merge repeats, shorten. Never drop a trap or a limit only to save space.

## 3. Skills

Say what you would add, change, merge, or delete, and why. Add one only if you needed the same non-obvious steps more than once, and fix an existing one before adding. If nothing qualifies, add nothing. Run any script you change, and say what you could not run.

## 4. Check

With the pages written:

```bash
node .agents/skills/delivery/handoff/scripts/check.mjs
```

It fails when a link, anchor, path, script, or commit they name does not exist, lists the decisions still unticked, and prints sizes before and after. Fix every miss. It cannot tell whether a command does what the page says: run the ones you changed.

## 5. Report

The pull request, the sizes, the skill changes, what was not checked, the line that starts the new session (`WORKFLOW.md`, "Starting a session", naming the first item if there is one), and "Decisions for you". Stop everything you started.
