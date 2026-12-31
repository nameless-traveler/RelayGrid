---
name: real-run
description: Run the built app against real PostgreSQL, Redis, mail and storage (throwaway containers on the owner's machine, services.sh in a sandbox) and drive it with the helper scripts. Use to run the integration and browser tests, and for any change to pages, auth, sessions, headers or the API. Not for pure unit-test changes.
---

# Real run

Unit tests do not show what a built app does. All commands run from the repository root; `S=.agents/skills/verification/real-run/scripts`.

## On the owner's machine (Docker)

Never run `services.sh` here, and never empty the development database.

**To check your own work**, use containers of your own, which leave the development database and mailbox alone:

```bash
API_INTERNAL_URL=http://127.0.0.1:4000 pnpm build
$S/apps.sh start --own --scanner   # rg-run-* containers, migrations, bucket, the apps
eval "$($S/apps.sh env)"           # in each shell that runs tests or helpers
pnpm test:e2e
pnpm test:integration
$S/apps.sh stop                    # apps and containers, with their data
```

`--scanner` is a stand-in that makes uploads wait for the worker's scan, as CI does.

**For the owner to try something**, use the development services: start and migrate as in [`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md), "Running it on the owner's machine" (back up first if a migration is pending: `docker compose --file infra/docker-compose.yml exec -T postgres pg_dump -U relaygrid -d relaygrid > <file>`), then `pnpm build` and `$S/apps.sh start`. It fills what an old `.env` lacks from `.env.example`; do not open `.env`. Afterwards `$S/apps.sh stop`, and `docker compose --file infra/docker-compose.yml stop <service>...` for the services you started (`down --volumes` deletes data).

## In a sandbox without Docker

Why the database needs password authentication is in [`WORKFLOW.md`](../../../../docs/agent-context/WORKFLOW.md).

1. `$S/services.sh start-db`. For the integration tests: `eval "$($S/services.sh env)" && pnpm db:migrate && pnpm test:integration`.
2. `API_INTERNAL_URL=http://127.0.0.1:4000 pnpm build`, then `$S/services.sh start-app`: migrations, a mail sink that answers like Mailpit, the API, the worker, and the web app. It refuses a build older than the source. It starts no object storage, so the upload step of `pnpm test:e2e` cannot pass.
3. `$S/services.sh stop`, also after a failure. Do not `pkill`.

## The helpers (both places)

They read sign-in mail through Mailpit's HTTP API (`MAILPIT_URL`) and load Playwright from `apps/web` (missing Chromium: `pnpm --filter @relaygrid/web exec playwright install chromium`).

- `node $S/api-helpers.mjs` tests the helpers against the running app; run it first. Then `node $S/example-flow.mjs` for the browser.
- `browser-helpers.mjs`: `signIn`, `trackViolations` (CSP refusals and page errors), `ok`. `api-helpers.mjs`: `signInApi`, `call`, `check`, `psql` (as the owner role), `strip`, `unique`, `finish`.
- Write your own checks outside the repository, from the step's acceptance criteria, and import the helpers by absolute path. Read the database for what a request wrote, and what a refused one did not.

## What makes a real run worth it

- Read the page, not only the status code: text, focus order, light and dark, 320 px.
- Prove your script can fail: change an expected value and see `FAIL`.
- Injection probes must change the served HTML (`page.route`); `page.evaluate` bypasses the CSP.
- `next dev` writes an untracked `apps/web/AGENTS.md`. Delete it before you commit.
