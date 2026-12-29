---
name: pr-link
description: Build the one-line prefilled GitHub link that carries the pull request description. Use whenever you send a patch; the owner wants the description as one clickable link.
---

# PR link

For patch delivery only. Under [`AGENTS.md`](../../../../AGENTS.md) pull requests are opened with `gh pr create` ([`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md)).

The owner asked for the description as **one clickable link**, not a block of text. The link opens GitHub's compare page with the title and body filled in. It only works after the owner pushes the branch.

1. Write the description to a file **outside the repository**, with the sections of [`.github/pull_request_template.md`](../../../../.github/pull_request_template.md) in order: What changed, How it was verified, Not verified, Decisions for the owner, Follow-ups found (not the Checklist, which is the owner's).
   - "Not verified" lists only what CI does not cover. The owner checks that CI is green before opening the pull request.
   - No model name, no session link, no "Generated with" line ([`AGENTS.md`](../../../../AGENTS.md), rule 5).
   - If a patch carries more than one backlog step, or is the first part of a step that could not fit one window, say which and why in "What changed".

2. From the repository root:

   ```bash
   node .agents/skills/delivery/pr-link/scripts/pr-link.mjs --branch <branch> --title "<title>" --body-file <file>
   ```

3. Put its single output line in the reply as it is. Do not shorten or re-encode it.

The script takes the repository from `git remote get-url origin` (or `--repo owner/name`) and the base from `--base` (default `main`). It stops if a section is missing or out of order, if a banned line is present, or if the link is too long for GitHub (about 8000 characters): then shorten the description, not the sections.
