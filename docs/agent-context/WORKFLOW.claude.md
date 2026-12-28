# Working with the owner, and verifying without Docker

How a coding agent delivers work in this repository. [`AGENTS.md`](../../AGENTS.md) holds the rules (its **Hard rules** win over this page); this page holds the habits that made those rules work, and the commands for checking a change in a sandbox that has no Docker daemon. CI is the reference environment either way.

## The owner and how they work

- The owner (GitHub `nameless-traveler`) is the primary author of every commit, applies patches themselves, pushes, opens the pull requests, and squash-merges after CI is green. An agent never pushes or merges.
- The owner is on a plan with a 5-hour usage limit. **Finish one step at a time, avoid long deliberation, and send the patch when the step is proven.** Proof is most of the cost, so a step is not cut into parts to keep it small; the Hard rules say how a patch is sized and when a step that will not fit one window may be cut.
- Sequencing is delegated: once told "choose the better alternative", weigh the options, pick one, and say why in a line. Decisions that involve accounts, credentials, cost, or visual identity belong to the owner: ask once, as one question with options and a recommendation, and do the unblocked work meanwhile.
- [ADR 0007](../adr/0007-standard-api-error-body-and-cursor-pagination.md) and [ADR 0008](../adr/0008-outbox-table-relay-access-and-retention.md) were accepted by the agent on that delegated authority. The owner may change them.
- Replies are short: what changed, what the owner must do next (the exact commands), and the next step. No recap of the work.

### Starting a session

The repository carries the state, not the chat, so a new session needs only this first message (the owner starts a new chat after each merged step, or whenever a chat has grown long, because a long chat spends the usage limit faster):

```text
Repo: https://github.com/nameless-traveler/relaygrid
Read AGENTS.md and follow its Hard rules. Your task is the next step in docs/agent-context/NEXT_TASK.md. Do only that step as one patch, then stop and wait for me.
```

Start from the latest `origin/main` (`git fetch origin`), and check that `NEXT_TASK.md` there names the step you were given: if a pull request was merged after the owner's message, the file may already have moved on. If the task and the file disagree, ask one question.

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

In the sandbox `pnpm build` needs `API_INTERNAL_URL=http://127.0.0.1:4000`. The [`clean-gate`](../../.agents/skills/delivery/clean-gate/SKILL.md) skill runs these lines on a clean checkout with your patch (it reads this block, so keep one command per line, with only a `# comment` after it).

`pnpm test` and `pnpm test:coverage` must pass **before** `pnpm build`, because CI runs them in that order. A workspace package that unit tests import at runtime needs an alias in `vitest.config.ts` (and `vitest.integration.config.ts`), or CI fails on a clean checkout. See [`API_CONVENTIONS.md`](../API_CONVENTIONS.md) for adding routes and [`README.md`](README.md) for the conventions the code relies on.

## Verifying in a sandbox without Docker

The integration tests need a real PostgreSQL with **password authentication** and a real Redis. Local trust-auth PostgreSQL hides a class of failures that broke CI once (see the `relaygrid_app` note in [`README.md`](README.md)). The sandbox usually has PostgreSQL 16 binaries and `redis-server`; CI uses PostgreSQL 18 and Redis 8, so assert behavior rather than version-specific SQLSTATEs.

Start and stop them with the [`real-run`](../../.agents/skills/verification/real-run/SKILL.md) skill, which holds the one copy of the commands:

```bash
S=.agents/skills/verification/real-run/scripts
$S/services.sh start-db && eval "$($S/services.sh env)"   # PostgreSQL and Redis, then the exports
pnpm db:migrate && pnpm test:integration
$S/services.sh stop                                        # when done: stops only what it started
```

The attachment integration test also needs S3-compatible storage on port 9000. Without Docker, download the RustFS release from GitHub (`rustfs/rustfs`, the version in `infra/docker-compose.yml`, `linux-x86_64-musl`), unzip it outside the repository, and run it with `RUSTFS_ACCESS_KEY=relaygrid RUSTFS_SECRET_KEY=relaygrid-local-password RUSTFS_ADDRESS=127.0.0.1:9000`.

PostgreSQL and Redis in the sandbox stop while a session sits idle (for example overnight). Before any test, break-check, or real run after a pause, run `$S/services.sh stop`, then `start-db`, `eval "$($S/services.sh env)"`, and `pnpm db:migrate` again; a refused connection (`ECONNREFUSED 127.0.0.1:5432`) means this happened, not that the change is broken.

After the integration tests, confirm the runtime role still logs in (`PGPASSWORD=relaygrid_app psql -h 127.0.0.1 -U relaygrid_app -d relaygrid -c 'select 1'`) before you stop the servers. If a needed tool is missing, say which one, why it matters, and the command that verifies the change, as `AGENTS.md` requires.

## Pitfalls that already cost a round trip

- **Browser tests in the sandbox.** The sandbox's Chromium can be a release behind the one the repository's Playwright expects, so `pnpm exec playwright test` fails to launch. Run it with an uncommitted `apps/web/playwright.local.config.ts` that spreads the base config and sets `use.launchOptions.executablePath` to the installed Chromium (`ls /opt/pw-browsers`), with the stack up (`real-run`'s `start-app`), as `cd apps/web && pnpm exec playwright test -c playwright.local.config.ts`. Delete that file and `apps/web/test-results` before you commit. CI runs the repository's own config.
- **Shared role password.** `relaygrid_app` is cluster-wide. A test that changes its password and does not restore it makes every later API start answer `/health/ready` with `503`.
- **Better Auth in tests.** It skips its origin and callback checks in a test environment, so `better-auth.ts` pins `disableOriginCheck: false`. The log line `Invalid callbackURL: https://evil.example/` in test output is that protection working; a test sends the hostile URL on purpose.
- **Fastify `onRoute`.** A hook added after `createApiServer` misses routes registered at creation. Use `server.printRoutes()` with `pathsInRouteTable` and `server.hasRoute()`, as `apps/api/src/openapi.test.ts` does.
- **Generated OpenAPI file.** `packages/contracts/openapi/v1.json` is excluded from Prettier so it stays byte-for-byte what the generator writes. Never edit it by hand; run `pnpm openapi:generate`.
- **Type checking.** `pnpm typecheck` skips `*.test.ts` in `apps/api`; there are known type errors in two auth test files (listed in [`README.md`](README.md)).
- **Coverage.** Thresholds are in `vitest.config.ts`. Code covered only by integration tests (`better-auth.ts`, `packages/db`, `cli.ts` wrappers, `testing/`) is excluded on purpose.
- **Prettier changes JSON and Markdown too.** Run `pnpm exec prettier --write <paths>` before `format:check`, except on the generated file.
