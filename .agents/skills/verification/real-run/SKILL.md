---
name: real-run
description: Start PostgreSQL, Redis and the built app in the sandbox (no Docker), drive it in Chromium, and stop it cleanly. Use to run the integration tests and for any change to pages, auth, sessions, headers or the API. Not for pure unit-test changes.
---

# Real run

## On the owner's machine (Docker)

Do not run `services.sh` or the helper scripts here: they are written for a disposable sandbox. Start the services as in [`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md), "Running it on the owner's machine", build, start the three apps (root `README.md`), and use `pnpm test:e2e` and `curl`. Sign-in mail is in Mailpit. Never empty the development database; use new email addresses and slugs. Stop what you started. "What makes a real run worth it" below still applies.

## In a sandbox without Docker

Unit tests do not show what a built app does. A real run found, among other things, a 404 page that broke the CSP and a long name that scrolled a 320 px screen. Why the database needs password authentication, and the gate itself, are in [`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md).

All commands run from the repository root; `S=.agents/skills/verification/real-run/scripts`.

1. **Database and Redis.** `$S/services.sh start-db`. For the integration tests:

   ```bash
   eval "$($S/services.sh env)" && pnpm db:migrate && pnpm test:integration
   ```

2. **The app.** Build first: `API_INTERNAL_URL=http://127.0.0.1:4000 pnpm build`. Then `$S/services.sh start-app` migrates, starts a mail sink, the API (`:4000`) and the web app (`:3000`). It refuses a build older than the source, because a stale build tests the wrong code. There is no Mailpit here: the sink takes the mail on `:1025`, appends it to `/var/tmp/rg-run/mail.jsonl`, and answers Mailpit's `GET /api/v1/messages` and `GET /api/v1/message/{ID}` on `:8025`, so the browser flow test runs unchanged: `pnpm test:e2e` (its Chromium must match the installed Playwright; if it says the executable is missing, a Playwright bump needs a newer sandbox image).

3. **The browser.** Playwright is installed globally, so run scripts with `NODE_PATH=$(npm root -g) node <script>`. Start from `$S/example-flow.mjs`; `$S/browser-helpers.mjs` has `signIn` (real form and emailed link), `trackViolations` (CSP refusals and page errors) and `ok`.

4. **The API without a browser.** For routes, import `$S/api-helpers.mjs` (`signInApi` signs in by the real magic link and returns a cookie; `call`, `check`, `psql` as the owner role, `strip` to compare error bodies, `unique` for slugs, `finish` for the exit code). Run `node $S/api-helpers.mjs` first: it is a self-test against the current build, so a broken helper shows before your checks do. Copy the helpers or an earlier script if it helps, but write the checks for this step from its acceptance criteria and read the database for what the request must have written (and what a refused request must not).

5. **Stop.** `$S/services.sh stop`, also after a failure. It ends only what it started, by pid, and deletes its data directories. Do not `pkill`; other sessions may run their own servers.

## What makes a real run worth it

- Read the page, not only the status code. Check the text and focus order a visitor gets, light and dark, at 320 px.
- Prove your script can fail: change one expected value and see `FAIL`. A flow that cannot fail proves nothing.
- Injection probes must change the served HTML (`page.route`). `page.evaluate` runs through the debugger and bypasses the CSP.
- Slugs persist between runs on the same database. Stop and start again, or `TRUNCATE organizations CASCADE`.
- `next dev` writes an untracked `apps/web/AGENTS.md`. Delete it before you commit.
- Say what you ran, and what you did not (Mailpit itself and PostgreSQL 18 are CI only; the sink copies only the two Mailpit calls the test makes). Never write that it works without having run it.
