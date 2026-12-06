# Definition of done

A step is done when it is **proven by running it**, not when the code looks right. The owner does not review each step line by line, so the agent must review its own work as a skeptical stranger would, and say plainly what it did not prove. Complete this page before sending any patch, and put the evidence in the pull request description (see [the template](../../.github/pull_request_template.md)).

Every item is either **done with evidence** (a command, an output, a probe you ran in this session), **not applicable** (say why in a few words), or **not verified** (say so, and why). "All tests pass" is not evidence unless you ran them in this session, on the patch applied to a clean `origin/main`.

## 1. The gate, on a clean checkout

- The full gate from [`WORKFLOW.md`](WORKFLOW.md), in the CI order (unit tests before the build), on a fresh `git worktree` of `origin/main` with your patch applied by `git am` and `pnpm install --frozen-lockfile`.
- Integration tests when the change touches the database, the API, or the worker.
- Anything CI does that you cannot run here (Docker Compose, the GitHub Actions start-and-probe steps) is listed under "Not verified", with the CI step that covers it.

## 2. Run the real thing

- If the change starts or serves anything, start the **built** artifact the way CI does and call it: status codes, response headers, the body, and the home page or route a user would open.
- Probe the **failure path** too: bad configuration, a dependency down, a missing session, a wrong role, an invalid body. Report what actually happens. Do not write "fails fast" or "returns 503" unless you saw the process exit or the status code.

## 3. Prove every check can fail

- **Tests:** break the behavior on purpose and see the test fail, then restore it. List what you broke in the PR description, one line each.
- **Lint rules, CI steps, validators, type checks:** feed each new one a deliberately bad input and see it reject it. A rule that was never seen failing may not be running at all. (This is how a missing accessibility lint rule was found: an `<img onClick>` without `alt` passed.)
- **Config that excludes or ignores files** (coverage excludes, lint ignores, `tsconfig` excludes, `.prettierignore`): check that nothing it hides needs checking. New code does not exclude its own tests from type checking.

## 4. Scope and cleanliness

- Only what the step asks for. Unrelated improvements go in their own step.
- Remove what the change replaces: leftover placeholder files, unused exports, dead scripts, stale comments and docs. Search for the old names.
- New dependencies: why this one, and the version style (the repo uses `^` ranges; an exact pin needs one line of justification).
- No secrets, tokens, or URLs with credentials in code, logs, docs, fixtures, or commit messages.

## 5. Security and tenant safety

- A new route sits behind the guards, appears in `tenantRouteSpecs`, in `apps/api/src/contract.integration.test.ts`, and in the OpenAPI operations (`pnpm openapi:generate`).
- A new tenant-owned table has `organization_id`, row-level-security policies, and privileges in its migration, with a test that another organization cannot read or write it.
- Web responses set sensible security headers; cookies are `HttpOnly`, `Secure` in production, and `SameSite`; nothing sensitive reaches the browser, logs, or error messages.

## 6. Accessibility (any user-facing change)

The target is WCAG 2.2 AA ([`PROJECT_PLAN.md`](../PROJECT_PLAN.md)). Do all of this, not only the automated scan:

- Operate the whole flow **with the keyboard only**: tab order follows the visual order, every control is reachable and usable, nothing traps focus, and focus is always visible.
- Every control has an accessible name; every input has a visible label; errors are tied to their input (`aria-describedby`, `aria-invalid`) and announced; the page has one `h1` and a sensible heading order, landmarks, a language, and a title that changes per page.
- After a submit, a route change, or an error, focus moves somewhere meaningful (the status message, the first invalid field, the page heading).
- Text contrast is at least 4.5:1 and interface contrast at least 3:1 in light and dark; the page works at 320 px wide and at 200 % zoom; motion respects `prefers-reduced-motion`; targets are at least 24 px.
- `eslint-plugin-jsx-a11y` is on and proven (section 3), and once the browser tests exist, they include an axe scan and a keyboard-only run.

## 7. Documentation

- The backlog **Status** line, the README "What works today", `docs/agent-context/README.md`, and `NEXT_TASK.md` are current. When a decision is made, there is an ADR or a line in the docs that says so.
- Every link and anchor you added resolves. Every command you wrote down works as written (run it).

## 8. Independent review before you send

You are not the best judge of your own work. Before sending the patch, start a **fresh reviewer** (a subagent, or a new session) that has not seen your reasoning, and give it only this page, `AGENTS.md`, and the diff (`git diff origin/main...HEAD`). Ask it to find gaps, not to approve:

```text
You are reviewing a patch for the Relaygrid repository as a skeptical senior engineer.
Read AGENTS.md, docs/agent-context/DEFINITION_OF_DONE.md, and the diff. Do not assume
anything works: run the commands, start the built app, and try to break it.
For every section of the Definition of Done, answer "proven", "not proven", or "not
applicable" with the evidence. List defects, risks, leftovers, misleading comments or
claims, missing tests, and anything the author could not have noticed. Rank them.
Do not edit files.
```

Fix what it finds, or list what you chose not to fix and why. Do not send the patch with unanswered findings.

## 9. Report honestly

The pull request description has these parts, in this order (the template provides them): **What changed**, **How it was verified** (commands and results, including the failure-path probes and the broken-on-purpose checks), **Not verified** (and what covers it), **Decisions for the owner** (one question, with options and a recommendation), and **Follow-ups found**. If something does not work or you are unsure, say so at the top. A short honest report is worth more than a long confident one.
