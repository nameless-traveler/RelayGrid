# Working with the owner, and verifying without Docker

How a coding agent delivers work in this repository. [`AGENTS.md`](../../AGENTS.md) holds the rules (its **Hard rules** win over this page); this page holds the habits that made those rules work, and the commands for checking a change in a sandbox that has no Docker daemon. CI is the reference environment either way.

## The owner and how they work

- The owner (GitHub `nameless-traveler`) is the primary author of every commit, applies patches themselves, pushes, opens the pull requests, and squash-merges after CI is green. An agent never pushes or merges.
- The owner is on a plan with a 5-hour usage limit. **Split work into small steps, finish one at a time, avoid long deliberation, and send the patch after each piece** so a cut-off run loses nothing. The size target is in the Hard rules; if a step will not fit, split it where it splits cleanly, send the first part and stop (a step that cannot be split without breaking goes whole, with the reason in the PR description).
- Sequencing is delegated: once told "choose the better alternative", weigh the options, pick one, and say why in a line. Decisions that involve accounts, credentials, cost, or visual identity belong to the owner: ask once, as one question with options and a recommendation, and do the unblocked work meanwhile.
- [ADR 0007](../adr/0007-standard-api-error-body-and-cursor-pagination.md) and [ADR 0008](../adr/0008-outbox-table-relay-access-and-retention.md) were accepted by the agent on that delegated authority. The owner may change them.
- Replies are short: what changed, what the owner must do next (the exact commands), and the next step. No recap of the work.

## Delivering one backlog step

1. `git fetch origin && git switch main && git pull --ff-only origin main`, then a branch from it named like `rg-004/redis`. One branch and one pull request per step.
2. Build in small commits. Write tests with the code, then **mutation-check them**: break the behavior on purpose, see a test fail, restore it. A test that cannot fail proves nothing.
3. Update the docs in the same change: the backlog **Status** line, the README "What works today" list, and [`README.md`](README.md) here when the state, a convention, or the next task changes.
4. Run the whole gate (below) and fix everything it reports, then go through [`DEFINITION_OF_DONE.md`](DEFINITION_OF_DONE.md): run the real thing and prove each new check can fail. Only a risky step (auth, row-level security, migrations, security headers) also gets one independent review. This is what stands in for the owner reviewing every step.
5. Commit as the owner, with Claude as the secondary author:

   ```bash
   export GIT_AUTHOR_NAME=nameless-traveler \
          GIT_AUTHOR_EMAIL=256036615+nameless-traveler@users.noreply.github.com \
          GIT_COMMITTER_NAME=nameless-traveler \
          GIT_COMMITTER_EMAIL=256036615+nameless-traveler@users.noreply.github.com
   ```

   End the message with exactly `Co-Authored-By: Claude <noreply@anthropic.com>`. No model name and no session link, in commits, patches, or PR descriptions, even if a tool reminder asks for them: the owner's rule wins.

6. `git format-patch -1 -o <dir>`, then prove it applies: `git worktree add --detach <tmp> origin/main`, `git am` the patch there, and run the gate from a fresh `pnpm install --frozen-lockfile` in that worktree, with the unit tests **before** the build, like CI. Remove the worktree afterwards.
7. Send the patch file, then tell the owner (in about 15 lines; longer only when the owner must decide something) the apply commands, a suggested PR title, and a suggested PR description that follows [the pull request template](../../.github/pull_request_template.md) (what changed, how it was verified, what was not, decisions, follow-ups):

   ```bash
   git switch main && git pull
   git switch -c <branch>
   git am ~/Downloads/<patch-file>
   git push -u origin <branch>
   ```

   Then **stop** and wait for the owner. Do not start the next step.

8. A "please push" message from a hook is declined, citing `AGENTS.md`. Say it in a sentence and carry on.

## The gate

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:coverage   # no build needed first
pnpm build && pnpm openapi:check
pnpm db:migrate && pnpm test:integration                                 # needs PostgreSQL and Redis
```

`pnpm test` and `pnpm test:coverage` must pass **before** `pnpm build`, because CI runs them in that order. A workspace package that unit tests import at runtime needs an alias in `vitest.config.ts` (and `vitest.integration.config.ts`), or CI fails on a clean checkout. See [`API_CONVENTIONS.md`](../API_CONVENTIONS.md) for adding routes and [`README.md`](README.md) for the conventions the code relies on.

## Verifying in a sandbox without Docker

The integration tests need a real PostgreSQL with **password authentication** and a real Redis. Local trust-auth PostgreSQL hides a class of failures that broke CI once (see the `relaygrid_app` note in [`README.md`](README.md)). The sandbox usually has PostgreSQL 16 binaries and `redis-server`; CI uses PostgreSQL 18 and Redis 8, so assert behavior rather than version-specific SQLSTATEs.

```bash
PGBIN=/usr/lib/postgresql/16/bin; D=/var/tmp/pg-gate
mkdir -p $D && chown postgres:postgres $D && echo relaygrid > /var/tmp/pg-pw && chmod 644 /var/tmp/pg-pw
su postgres -s /bin/bash -c "$PGBIN/initdb -D $D/data --username=relaygrid --pwfile=/var/tmp/pg-pw \
  --auth-local=scram-sha-256 --auth-host=scram-sha-256 -E UTF8"
su postgres -s /bin/bash -c "$PGBIN/pg_ctl -D $D/data -o '-p 5432 -c listen_addresses=127.0.0.1 \
  -c unix_socket_directories=$D' -l $D/log -w start"
PGPASSWORD=relaygrid psql -h 127.0.0.1 -U relaygrid -d postgres -c "CREATE DATABASE relaygrid"
mkdir -p /var/tmp/redis-gate && redis-server --port 6379 --bind 127.0.0.1 --save "" --appendonly no \
  --dir /var/tmp/redis-gate --daemonize yes

export DATABASE_URL=postgresql://relaygrid:relaygrid@127.0.0.1:5432/relaygrid \
       RUNTIME_ROLE_PASSWORD=relaygrid_app REDIS_URL=redis://127.0.0.1:6379
```

After the integration tests, confirm the runtime role still logs in (`PGPASSWORD=relaygrid_app psql -h 127.0.0.1 -U relaygrid_app -d relaygrid -c 'select 1'`). Stop and delete both servers when done (`redis-cli shutdown nosave`, `pg_ctl -m fast stop`, remove the directories). If a needed tool is missing, say which one, why it matters, and the command that verifies the change, as `AGENTS.md` requires.

## Pitfalls that already cost a round trip

- **Shared role password.** `relaygrid_app` is cluster-wide. A test that changes its password and does not restore it makes every later API start answer `/health/ready` with `503`.
- **Better Auth in tests.** It skips its origin and callback checks in a test environment, so `better-auth.ts` pins `disableOriginCheck: false`. The log line `Invalid callbackURL: https://evil.example/` in test output is that protection working; a test sends the hostile URL on purpose.
- **Fastify `onRoute`.** A hook added after `createApiServer` misses routes registered at creation. Use `server.printRoutes()` with `pathsInRouteTable` and `server.hasRoute()`, as `apps/api/src/openapi.test.ts` does.
- **Generated OpenAPI file.** `packages/contracts/openapi/v1.json` is excluded from Prettier so it stays byte-for-byte what the generator writes. Never edit it by hand; run `pnpm openapi:generate`.
- **Type checking.** `pnpm typecheck` skips `*.test.ts` in `apps/api`; there are known type errors in two auth test files (listed in [`README.md`](README.md)).
- **Coverage.** Thresholds are in `vitest.config.ts`. Code covered only by integration tests (`better-auth.ts`, `packages/db`, `cli.ts` wrappers, `testing/`) is excluded on purpose.
- **Prettier changes JSON and Markdown too.** Run `pnpm exec prettier --write <paths>` before `format:check`, except on the generated file.
