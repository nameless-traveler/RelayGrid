# Definition of done

A step is done when it is **proven by running it**, not when the code looks right. The owner does not review each step line by line, so check your own work as a skeptical stranger would, and say plainly what you did not prove. Put the evidence in the pull request description (see [the template](../../.github/pull_request_template.md)).

Every item is **done with evidence** (a command and its output from this session), **not applicable** (a few words why), or **not verified** (say so, and why). Keep it cheap: sections 1 to 5 apply to every step; sections 6 to 8 only when the step touches that area.

## Every step

### 1. The gate, on a clean checkout

- The full gate from [`WORKFLOW.md`](WORKFLOW.md), in the CI order (unit tests before the build), on a fresh `git worktree` of `origin/main` with your patch applied by `git am` and `pnpm install --frozen-lockfile`. Integration tests too when the change touches the database, the API, or the worker.
- Anything CI does that you cannot run here (Docker Compose, the GitHub Actions start-and-probe steps) goes under "Not verified", with the CI step that covers it.

### 2. Run the real thing

If the change starts or serves anything, start the **built** artifact the way CI does and call it, and probe one **failure path** (bad configuration, a dependency down, a missing session, an invalid body). Report what you saw: do not write "fails fast" or "returns 503" unless you saw the process exit or the status code.

### 3. Prove every check can fail

- **Tests:** break the behavior on purpose, see the test fail, restore it. One line per break in the PR description.
- **Lint rules, CI steps, validators, type checks:** feed each new one a deliberately bad input and see it reject it. A rule never seen failing may not be running.
- **Config that excludes or ignores files** (coverage, lint, `tsconfig`, `.prettierignore`): check it hides nothing that needs checking. New code does not exclude its own tests from type checking.

### 4. Scope and cleanliness

- Only what the step asks for (and near the size target in [`AGENTS.md`](../../AGENTS.md); over it only when the step cannot be split without breaking). Unrelated improvements go in the follow-ups.
- Remove what the change replaces: placeholder files, unused exports, dead scripts, stale comments and docs. Search for the old names.
- New dependencies: why this one, with a `^` range (an exact pin needs one line of justification). No secrets, tokens, or URLs with credentials anywhere.

### 5. Documentation and report

- Update the backlog **Status** line, the README "What works today", `docs/agent-context/README.md`, and `NEXT_TASK.md` when they change. A decision gets an ADR or a line in the docs. Every link and command you wrote works as written.
- The pull request description follows the template, in this order: **What changed**, **How it was verified** (commands and results, including the failure-path probe and the breaks), **Not verified**, **Decisions for the owner** (one question, options, a recommendation), **Follow-ups found**. If something does not work or you are unsure, say so at the top. A short honest report beats a long confident one.

## Only when the step touches it

### 6. Security and tenant safety (routes, tables, web responses, cookies)

- A new route sits behind the guards, appears in `tenantRouteSpecs`, in `apps/api/src/contract.integration.test.ts`, and in the OpenAPI operations (`pnpm openapi:generate`).
- A new tenant-owned table has `organization_id`, row-level-security policies, and privileges in its migration, with a test that another organization cannot read or write it.
- Web responses set sensible security headers; cookies are `HttpOnly`, `Secure` in production, and `SameSite`; nothing sensitive reaches the browser, logs, or error messages.

### 7. Accessibility (user-facing changes)

The target is WCAG 2.2 AA ([`PROJECT_PLAN.md`](../PROJECT_PLAN.md)). The automated scan is not enough:

- Operate the whole flow **with the keyboard only**: tab order follows the visual order, nothing traps focus, focus is always visible.
- Every control has an accessible name; every input a visible label; errors are tied to their input (`aria-describedby`, `aria-invalid`) and announced; one `h1`, landmarks, a page language, a title that changes per page.
- After a submit, a route change, or an error, focus moves somewhere meaningful.
- Contrast at least 4.5:1 for text and 3:1 for interface parts, light and dark; usable at 320 px wide and 200 % zoom; `prefers-reduced-motion` respected; targets at least 24 px.
- `eslint-plugin-jsx-a11y` is a partial check. The browser flow test (`apps/web/e2e/`, `pnpm test:e2e`) automates the keyboard-only run and an axe scan in light and dark; a new user-facing page or flow extends it. It does not replace a screen-reader check or a look at the page at 200% zoom.

### 8. Independent review (risky steps only)

A step is risky when it changes authentication, sessions, row-level security, migrations, security headers, or anything hard to undo. Docs-only changes, test additions, dependency bumps, and small refactors are not.

For a risky step, start **one** fresh reviewer (a subagent or a new session) that has not seen your reasoning. Give it only this page, `AGENTS.md`, and `git diff origin/main...HEAD`, and one pass:

```text
You are reviewing a patch for the Relaygrid repository as a skeptical senior engineer.
Read AGENTS.md, docs/agent-context/DEFINITION_OF_DONE.md, and the diff. Run the commands
and try to break the built app. List defects, risks, leftovers, misleading claims, and
missing tests, ranked. Do not edit files. Keep the answer under 40 lines.
```

Fix what it finds or list what you chose not to fix and why. Do not run a second round, and do not use it to avoid doing sections 1 to 5 yourself.
