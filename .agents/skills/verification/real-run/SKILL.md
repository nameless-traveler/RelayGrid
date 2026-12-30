---
name: real-run
description: Run the built app against real PostgreSQL, Redis and mail (Docker on the owner's machine, services.sh in a sandbox) and drive it with the helper scripts. Use to run the integration tests and for any change to pages, auth, sessions, headers or the API. Not for pure unit-test changes.
---

# Real run

Unit tests do not show what a built app does. A real run found, among other things, a 404 page that broke the CSP and a long name that scrolled a 320 px screen. Start the app (one of the two sections below), then use the helpers. All commands run from the repository root; `S=.agents/skills/verification/real-run/scripts`.

## On the owner's machine (Docker)

Never run `services.sh` here, and never empty the development database.

1. Start the services and migrate as in [`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md), "Running it on the owner's machine". If migrations are pending, back the database up first, outside the repository: `docker compose --file infra/docker-compose.yml exec -T postgres pg_dump -U relaygrid -d relaygrid > <file>`.
2. `pnpm build`, then start the API and the web app, and the worker when the change touches notifications or email (root `README.md`, "Process configuration and health checks"). The apps read their own `.env` files; do not open them. The upload step of `pnpm test:e2e` also needs `pnpm storage:setup` and `STORAGE_ORIGIN` on the web app: if the page's `connect-src` does not name the storage, start it with `STORAGE_ORIGIN=http://localhost:9000`.
3. When done, stop what you started and check that it has stopped ([`AGENTS.md`](../../../../AGENTS.md), rule 9). For containers, name the services you started, so that those already running stay up: `docker compose --file infra/docker-compose.yml --profile scanning stop <service>...` (`stop` keeps their data; `down --volumes` deletes it). The accounts and records your checks made stay in the database.

## In a sandbox without Docker

Why the database needs password authentication, and the gate itself, are in [`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md).

1. `$S/services.sh start-db`. For the integration tests:

   ```bash
   eval "$($S/services.sh env)" && pnpm db:migrate && pnpm test:integration
   ```

2. Build: `API_INTERNAL_URL=http://127.0.0.1:4000 pnpm build`. Then `$S/services.sh start-app` migrates, starts a mail sink, the API (`:4000`) and the web app (`:3000`). It refuses a build older than the source. The sink takes mail on `:1025` and answers Mailpit's `GET /api/v1/messages` and `GET /api/v1/message/{ID}` on `:8025`, so the helpers and `pnpm test:e2e` use it as they use Mailpit. The upload step of `pnpm test:e2e` needs object storage, which `services.sh` does not start.
3. `$S/services.sh stop`, also after a failure. It ends only what it started, by pid, and deletes its data directories. Do not `pkill`; other sessions may run their own servers.

## The helpers (both places)

They read sign-in mail through the Mailpit HTTP API (`MAILPIT_URL`, default `:8025`) and load Playwright from `apps/web`. If Chromium is missing: `pnpm --filter @relaygrid/web exec playwright install chromium` (a sandbox that cannot download needs an image with the matching browser).

- **First.** `node $S/api-helpers.mjs` is a self-test against the running app, so a broken helper shows before your checks do. Then `node $S/example-flow.mjs` for the browser.
- **The browser.** Start from `$S/example-flow.mjs`; `$S/browser-helpers.mjs` has `signIn` (real form and emailed link), `trackViolations` (CSP refusals and page errors) and `ok`.
- **The API without a browser.** `$S/api-helpers.mjs` has `signInApi` (real magic link, returns a cookie), `call`, `check`, `psql` as the owner role (inside the Compose container when `psql` is not installed), `strip` to compare error bodies, `unique` for emails and slugs, and `finish` for the exit code.
- **Your checks.** Write them outside the repository, from the step's acceptance criteria, and import the helpers by absolute path (they find the repository from their own location). Read the database for what a request must have written, and what a refused one must not.

## What makes a real run worth it

- Read the page, not only the status code. Check the text and focus order a visitor gets, light and dark, at 320 px.
- Prove your script can fail: change one expected value and see `FAIL`. A flow that cannot fail proves nothing.
- Injection probes must change the served HTML (`page.route`). `page.evaluate` runs through the debugger and bypasses the CSP.
- Emails and slugs persist between runs: use `unique`. In a sandbox only, you can also stop and start again for an empty database.
- `next dev` writes an untracked `apps/web/AGENTS.md`. Delete it before you commit.
- Say what you ran, and what you did not (a sandbox has neither Mailpit nor PostgreSQL 18). Never write that it works without having run it.
