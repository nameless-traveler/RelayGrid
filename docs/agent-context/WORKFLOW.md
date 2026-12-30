# Working with the owner

How a step is delivered. [`AGENTS.md`](../../AGENTS.md) holds the rules (its **Hard rules** win over this page).

## The owner and how they work

- The owner (GitHub `nameless-traveler`) is the only author of every commit, gets each pull request reviewed, and squash-merges after CI is green. An agent never merges.
- Choosing between technical alternatives is delegated: pick one and say why in a line. Accounts, credentials, cost, and visual identity belong to the owner: ask once, with options and a recommendation, and do the unblocked work meanwhile.
- Every chosen rule, limit, or permission goes in [`DECISIONS.md`](../DECISIONS.md).
- Replies are short: what changed, the pull request link, what the owner must do next.
- A numbered list from the owner is the whole scope. "Start" or "next steps" means the next step in `NEXT_TASK.md`.
- When the owner says a pull request is merged, confirm it (`gh pr view <number>`) and start from the latest `main`.
- The owner agrees to decisions in a message; tick those rows in the next pull request.
- Use no paid service.
- Services you did not start are not your concern: leave them, and leave them out of reports.

### Starting a session

```text
Read AGENTS.md and follow its Hard rules. Your task is the next step in docs/agent-context/NEXT_TASK.md. Do only that step as one pull request, then stop and wait for me.
```

## Delivering one backlog step

1. `git fetch origin && git switch main && git pull --ff-only origin main`, then a branch named like `rg-010/operations`. Check that `NEXT_TASK.md` names the step you were given.
2. Build in small commits. Write tests with the code, then **mutation-check them**: break the behavior on purpose, see a test fail, restore it (the `break-check` skill does this).
3. Update the docs in the same change: the backlog **Status** line, the README "What works today" list, and [`README.md`](README.md) here when the state, a convention, or the next task changes.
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

Without `apps/web/.env`, `pnpm build` needs `API_INTERNAL_URL=http://127.0.0.1:4000`. Keep one command per line in this block, with only a `# comment` after it (a script reads it).

`pnpm test` and `pnpm test:coverage` must pass **before** `pnpm build`, because CI runs them in that order. A workspace package that unit tests import at runtime needs an alias in `vitest.config.ts` (and `vitest.integration.config.ts`), or CI fails on a clean checkout. See [`API_CONVENTIONS.md`](../API_CONVENTIONS.md) for adding routes and [`README.md`](README.md) for the conventions the code relies on.

## Running it on the owner's machine

Docker is available. Containers of other projects may be running (one has used `127.0.0.1:5433`): leave them. CI is the reference: it runs Node 22 (`.node-version`), so use Node 22 locally, or say under "Not verified" which version you used.

The owner creates the `.env` files once, from each `.env.example` (see the root [`README.md`](../../README.md), "Installation"). Then:

```bash
pnpm services:up && pnpm db:migrate && pnpm storage:setup
DATABASE_URL=postgresql://relaygrid:relaygrid@127.0.0.1:5432/relaygrid REDIS_URL=redis://127.0.0.1:6379 pnpm test:integration
```

That address is the local placeholder CI uses, not a secret. The integration tests create and drop their own throwaway database. Sign-in mail arrives in Mailpit (`http://localhost:8025`).

## Kiro permissions

[`kiro-permissions.yaml`](kiro-permissions.yaml) lets Kiro run the usual commands without asking and refuses the dangerous ones. The owner copies it to `~/.kiro/settings/permissions.yaml` (merge by hand if that file exists; it applies to every project). Permissions are a guard against mistakes, not a sandbox: a script run through an allowed command is not checked.

## Pitfalls that already cost a round trip

- **Browser tests.** Install the browser once (`pnpm --filter @relaygrid/web exec playwright install chromium`), start the stack, then `pnpm test:e2e`.
- **Shared role password.** `relaygrid_app` is cluster-wide. A test that changes its password and does not restore it makes every later API start answer `/health/ready` with `503`.
- **Better Auth in tests.** It skips its origin and callback checks in a test environment, so `better-auth.ts` pins `disableOriginCheck: false`. The log line `Invalid callbackURL: https://evil.example/` in test output is that protection working; a test sends the hostile URL on purpose.
- **Fastify `onRoute`.** A hook added after `createApiServer` misses routes registered at creation. Use `server.printRoutes()` with `pathsInRouteTable` and `server.hasRoute()`, as `apps/api/src/openapi.test.ts` does.
- **Generated OpenAPI file.** `packages/contracts/openapi/v1.json` is excluded from Prettier so it stays byte-for-byte what the generator writes. Never edit it by hand; run `pnpm openapi:generate`.
- **Type checking.** `pnpm typecheck` skips `*.test.ts` in `apps/api`; see "Open follow-ups" in [`README.md`](README.md).
- **Coverage.** Thresholds are in `vitest.config.ts`. Code covered only by integration tests (`better-auth.ts`, `packages/db`, `cli.ts` wrappers, `testing/`) is excluded on purpose.
- **Prettier changes JSON and Markdown too.** Run `pnpm exec prettier --write <paths>` before `format:check`, except on the generated file. It pads table cells, so edit a table row by matching its start.
- **Old `.env` files.** The owner's lack newer settings (seen 2026-12-30: the worker's mail and storage settings and the web app's `STORAGE_ORIGIN`). Do not open them; the `real-run` skill fills the gaps from `.env.example`.
- **Leftover processes.** Apps from an earlier session have held ports 3000 and 4001 for hours, and browser tests then fail with `EADDRINUSE`. Check the ports before you start (`real-run`).
- **Development database behind.** Pages say "Something went wrong" while a migration is pending: back up, then migrate (`real-run`, step 1).
- **The sign-in limit** is off outside production; a test of it passes `rateLimit: true`.
- **Test code.** `execSync` blocks the event loop and drops kept-alive connections: use `exec`. Vitest's `toEqual` on multi-megabyte buffers times out: compare with `.equals`. `pino` does not resolve from `apps/api`: use `createLogger` with a `destination`.
- **Web component tests.** Put `// @vitest-environment jsdom` on the first line. Next.js adds a `role="alert"` route announcer, so pick a page's alert by class or text.
- **Commands Kiro refuses.** One that names `services.sh` before another argument is denied, even to read it: name it last. One its permission check cannot parse (seen: `echo == ;`) is not run: quote such text.
- **Pull requests.** `gh pr checks --watch` prints nothing until the checks finish. Write the body file before you call `gh pr create`, not alongside it: done at once, the body came out empty.
- **`/tmp`** does not last between sessions.
