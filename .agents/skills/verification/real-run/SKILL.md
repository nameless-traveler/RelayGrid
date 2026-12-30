---
name: real-run
description: Run the built app against real PostgreSQL, Redis and mail (Docker on the owner's machine, services.sh in a sandbox) and drive it with the helper scripts. Use to run the integration tests and for any change to pages, auth, sessions, headers or the API. Not for pure unit-test changes.
---

# Real run

Unit tests do not show what a built app does. A real run found, among other things, a 404 page that broke the CSP and a long name that scrolled a 320 px screen. Start the app (one of the two sections below), then use the helpers. All commands run from the repository root; `S=.agents/skills/verification/real-run/scripts`.

## On the owner's machine (Docker)

Never run `services.sh` here, and never empty the development database.

1. Start the services and migrate as in [`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md), "Running it on the owner's machine". If migrations are pending, back the database up first, outside the repository: `docker compose --file infra/docker-compose.yml exec -T postgres pg_dump -U relaygrid -d relaygrid > <file>`.
2. `pnpm build`. Check that the ports are free (`ss -ltnp`: 3000, 4000, 4001, 3310). Start all three apps, the worker too: it sends notifications and email, and with a scanner it is what adds an upload. Each command starts the process itself, so the saved pid is the one to stop. `.env` wins over `.env.example`, which only fills what an old `.env` lacks; do not open `.env`.

   ```bash
   mkdir -p /tmp/relaygrid-run
   (cd apps/api && exec setsid node --env-file=.env.example --env-file=.env dist/main.js >/tmp/relaygrid-run/api.log 2>&1) & echo $! >/tmp/relaygrid-run/api.pid
   (cd apps/worker && exec setsid node --env-file=.env.example --env-file=.env dist/main.js >/tmp/relaygrid-run/worker.log 2>&1) & echo $! >/tmp/relaygrid-run/worker.pid
   (cd apps/web && STORAGE_ORIGIN=http://localhost:9000 exec setsid node_modules/.bin/next start >/tmp/relaygrid-run/web.log 2>&1) & echo $! >/tmp/relaygrid-run/web.pid
   ```

   The upload step of `pnpm test:e2e` also needs `pnpm storage:setup` once. To scan uploads, put `CLAMAV_ADDRESS=localhost:3310` before the API and worker commands (inside the parentheses, before `exec`) and before `pnpm test:e2e`, and start a scanner: the real one (root `README.md`) or the stand-in:

   ```bash
   (exec setsid node apps/worker/dist/testing/fake-clamd.js 3310 >/tmp/relaygrid-run/clamd.log 2>&1) & echo $! >/tmp/relaygrid-run/clamd.pid
   ```

3. When done, run `kill $(cat /tmp/relaygrid-run/*.pid) && rm /tmp/relaygrid-run/*.pid` and check that the ports are free again ([`AGENTS.md`](../../../../AGENTS.md), rule 9). For containers, name the services you started, so that those already running stay up: `docker compose --file infra/docker-compose.yml --profile scanning stop <service>...` (`stop` keeps their data; `down --volumes` deletes it). The accounts and records your checks made stay in the database.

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
