# Working with the owner

How a step is delivered. [`AGENTS.md`](../../AGENTS.md) holds the rules (its **Hard rules** win over this page).

## The owner and how they work

- The owner (GitHub `nameless-traveler`) gets each pull request reviewed and squash-merges once CI is green.
- Choosing between technical alternatives is delegated: pick one and say why in a line. Accounts, credentials, cost, and visual identity belong to the owner: ask once, with options and a recommendation, and do the unblocked work meanwhile.
- Replies are short: what changed, the pull request link, what the owner must do next.
- A numbered list from the owner is the whole scope. "Start" or "next steps" means the next step in `NEXT_TASK.md`.
- When the owner says a pull request is merged, confirm it (`gh pr view <number>`) and start from the latest `main`.
- The owner agrees to decisions in a message; tick those rows in the next pull request.
- Use no paid service.
- One numbered step is one pull request. When the owner asks to be told something before code is written (a rule to choose, with your recommendation), answer and wait.
- A session can be cut off by the network or the battery. When told to continue, check `git status`, the ports, the containers, and any pull request before redoing anything.
- Services you did not start are not your concern: leave them, and leave them out of reports.

### Starting a session

```text
Read AGENTS.md and follow its Hard rules. Your task is the next step in docs/agent-context/NEXT_TASK.md. Do only that step as one pull request, then stop and wait for me.
```

## Delivering one backlog step

1. `git fetch origin && git switch main && git pull --ff-only origin main`, then a branch named like `rg-010/operations`. Check that `NEXT_TASK.md` names the step you were given.
2. Build in small commits. Write tests with the code, then **mutation-check them**: break the behavior on purpose, see a test fail, restore it (the `break-check` skill does this).
3. Update the docs in the same change ([`AGENTS.md`](../../AGENTS.md), "Working rules").
4. Run the gate (below) with everything committed, then go through [`DEFINITION_OF_DONE.md`](DEFINITION_OF_DONE.md).
5. `git push -u origin <branch>`, write the description from [the template](../../.github/pull_request_template.md) to a file outside the repository, and `gh pr create --draft --title "<title>" --body-file <file>`.
6. Watch CI with `gh pr checks --watch`. Fix failures on the same branch until it is green, then `gh pr ready`.
7. Tell the owner the pull request number and **stop**.
8. When the owner brings review findings, check each one, fix it or say why not, push, get CI green again, and update the description.

## The gate

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:coverage   # no build needed first
pnpm build && pnpm openapi:check
pnpm db:migrate && pnpm test:integration                                 # needs PostgreSQL and Redis
```

Without `apps/web/.env`, `pnpm build` and `next start` need `API_INTERNAL_URL=http://127.0.0.1:4000`. Keep one command per line in this block, with only a `# comment` after it (a script reads it).

`pnpm test` and `pnpm test:coverage` must pass **before** `pnpm build`, because CI runs them in that order. A workspace package that unit tests import at runtime needs an alias in `vitest.config.ts` (and `vitest.integration.config.ts`), or CI fails on a clean checkout. See [`API_CONVENTIONS.md`](../API_CONVENTIONS.md) for adding routes and [`README.md`](README.md) for the conventions the code relies on.

## Running it on the owner's machine

Docker is available. Containers of other projects may be running (one has used `127.0.0.1:5433`): leave them. CI is the reference: it runs Node 22 (`.node-version`), so use Node 22 locally, or say under "Not verified" which version you used.

To check your own work, use the throwaway containers of the [`real-run`](../../.agents/skills/verification/real-run/SKILL.md) skill. The owner's development services are for the owner to try things. The owner creates their `.env` files once, from each `.env.example` (see the root [`README.md`](../../README.md), "Installation"). Then:

```bash
pnpm services:up && pnpm db:migrate && pnpm storage:setup
DATABASE_URL=postgresql://relaygrid:relaygrid@127.0.0.1:5432/relaygrid REDIS_URL=redis://127.0.0.1:6379 pnpm test:integration
```

That address is the local placeholder CI uses, not a secret. The integration tests create and drop their own throwaway database. Sign-in mail arrives in Mailpit (`http://localhost:8025`).

## Kiro permissions

[`kiro-permissions.yaml`](kiro-permissions.yaml) lets Kiro run the usual commands without asking and refuses the dangerous ones. The owner copies it to `~/.kiro/settings/permissions.yaml` (merge by hand if that file exists; it applies to every project). Permissions are a guard against mistakes, not a sandbox: a script run through an allowed command is not checked.

## Pitfalls that already cost a round trip

The owner's machine:

- **Old `.env` files** lack newer settings. Do not open them; `real-run` fills the gaps from `.env.example`.
- **Leftover processes** hold ports 3000 and 4001, and browser tests then fail with `EADDRINUSE`. Start and stop apps with `real-run`; stopping `next dev` can leave its `next-server` child. A script of your own that starts a server must stop it on every exit (`trap ... EXIT`), or a failed check leaves it running.
- **Development database behind.** Pages say "Something went wrong" while a migration is pending. A migration already applied there does not run again, so change it with a new one.
- **`/tmp`** does not last between sessions or a reboot.

Permissions and tools:

- **Commands Kiro refuses.** One that names `services.sh` before another argument is denied, even to read it: name it last. One its permission check cannot parse (seen: `echo == ;`, and a long here-document) is not run: write the script with the file tool, then run it. Only `rg-*` branches push without asking, and `docker` commands ask.
- **Pull requests.** `gh pr checks --watch` prints nothing for about 6 minutes. Write the body file before `gh pr create`, not alongside it.
- **Prettier** pads table cells, so edit a table row by matching its start; a cell longer than the widest repads the whole table. It also rewraps code, so copy a `break-check` `old` string after formatting.
- **Built packages.** Vitest reads `packages/*` from source, but an app's `typecheck` and the built apps read `dist`: build a changed package first.
- **`set -a; . ./.env.example`** overwrites variables you exported, `REDIS_URL` included.

Tests:

- **Where to run.** `vitest` finds no tests from an app's folder: run it from the root. The attachment and scan integration tests fail with `ECONNREFUSED` without object storage at `S3_ENDPOINT` (default `:9000`).
- **Shared role password.** `relaygrid_app` is cluster-wide. A test that changes it and does not restore it makes every later API start answer `/health/ready` with `503`.
- **A new route** also goes into the route list in `packages/contracts/src/openapi.test.ts`, and a new service into the server built in `apps/api/src/openapi.test.ts`.
- **The tenant matrix** shares one world: whatever a spec creates is seen by later assertions.
- **Better Auth** skips its origin checks and sign-in limit in tests unless told (`better-auth.ts`; a test of the limit passes `rateLimit: true`). `Invalid callbackURL: https://evil.example/` in test output is the protection working.
- **Fastify `onRoute`.** A hook added after `createApiServer` misses routes registered at creation: use `server.printRoutes()` and `server.hasRoute()`.
- **`execSync`** blocks the event loop and drops kept-alive connections: use `exec`. `toEqual` on multi-megabyte buffers times out: use `.equals`. `pino` does not resolve from `apps/api`: use `createLogger` with a `destination`.
- **Web tests.** Put `// @vitest-environment jsdom` first. A page test that fakes a whole module breaks when it gains an export: keep the real ones with `importOriginal`. `click()` gives no focus: focus first when the test is about where focus goes.
- **Browser tests.** Playwright matches names as substrings ("Members" also matches "Your membership"): pass `exact: true`. A page has several `role="status"` lines, so find a form's notice by its text, and Next.js adds a `role="alert"` announcer. `jsx-a11y` reads a component prop named `role` as ARIA.
