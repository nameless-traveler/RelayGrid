# Skills

One line per skill. Open only the one that matches your task; do not read the others. The rules for using skills are in [`AGENTS.md`](../../AGENTS.md), "Skills".

## delivery

- [`handoff`](delivery/handoff/SKILL.md): hand over to a new session: what to write down and where, what to trim, and a check that everything named exists. Use when the owner asks for a handoff.
- [`pr-link`](delivery/pr-link/SKILL.md): patch delivery only: the one-line prefilled pull request link.
- [`clean-gate`](delivery/clean-gate/SKILL.md): patch delivery only, sandbox only: the gate on a clean checkout.

## verification

- [`break-check`](verification/break-check/SKILL.md): break the code on purpose, one change at a time, and see a test fail. Use after you write or change tests.

- [`real-run`](verification/real-run/SKILL.md): run the built app and drive it with the helper scripts (on the owner's machine or in a sandbox). Use for any change to pages, auth, sessions, headers or the API.
- [`independent-review`](verification/independent-review/SKILL.md): one sub-agent looks for vulnerabilities in a risky change.

## Adding a skill

Make one when you have done the same multi-step workflow several times, expect to do it again, and it is not specific to one backlog step.

1. Put it in the folder of its type, `.agents/skills/<type>/<skill>/SKILL.md`; start a new type folder only for a new kind of work (a database migration skill goes in `database-migration/`, next to its 2 or 3 siblings).
2. Start the file with a `name` and a one-sentence `description` that says when to use it (and when not). Keep it to about 60 lines. Link to the page that holds a rule; do not copy the rule.
3. If a step is mechanical, put it in `scripts/` next to `SKILL.md` and run it for real before you send the patch; say so in the pull request.
4. Add one line to this index in the same patch. A skill that is not listed here will not be found.
5. Send it as its own pull request, never inside a backlog step.
