# Relaygrid — Working Context

Open only the heading you need ([`AGENTS.md`](../../AGENTS.md), "Read first"). Relaygrid is a multi-tenant delivery-operations platform; the rationale is in [`PROJECT_PLAN.md`](../PROJECT_PLAN.md), decisions in [`adr/`](../adr/README.md) and [`DECISIONS.md`](../DECISIONS.md), and data in [`DATA_MODEL.md`](../DATA_MODEL.md) and [`TENANT_ISOLATION.md`](../TENANT_ISOLATION.md).

### Repository map

- `apps/api`: the Fastify API. `src/server.ts` assembles it, `src/auth/` holds Better Auth, `src/organizations/` the tenant guards, and `src/testing/` the tenant test harness.
- `apps/worker`: the outbox relay (`src/relay.ts`: notifications and email) and the upload scan loop (`src/scan.ts`).
- `apps/web`: the Next.js web app; pages under `src/app/`, the browser flow test under `e2e/`.
- `packages/db` (schema, migrations in `drizzle/`, repositories, `withContext`, `withOutbox`), `packages/contracts` (zod shapes and the generated OpenAPI document), `packages/domain` (pure rules), `packages/config`, `packages/observability`, and `packages/design-system`.
- `infra/docker-compose.yml`, `.github/workflows/ci.yml`, and `.agents/skills/` (see "Skills" in `AGENTS.md`).

## Current status

RG-001 to RG-009 and RG-011 are done; RG-010 is in progress. [`NEXT_TASK.md`](NEXT_TASK.md) says what is next.

### Conventions the code relies on

The rules that bind every task are in [`AGENTS.md`](../../AGENTS.md) ("Invariants (never break)"), and how to write a route in [`API_CONVENTIONS.md`](../API_CONVENTIONS.md). Below is only what can be broken without noticing.

- Take `lockMembership` first in a transaction (`packages/db/src/repositories/active-membership.ts`): exclusive to change who is a member or their role, shared to name a member as owner or assignee or to open finished work again. A new kind of record that names a member also goes into `unfinished-work.ts`, and into `stillNamed` in `members.ts`, or a former member's name is missing from it.
- A page reads names (`fetchMembers`, `fetchFormerNames`) only for owners and operators. A filter must not reveal what `organizations/privacy.ts` masks.
- A change writes nothing when nothing changes, and activity and event payloads hold no personal data.
- A new kind of event notifies nobody until a rule in `packages/domain/src/notifications.ts` names it.
- Never sign a `PUT` for a confirmed file, and list and serve only files with `uploaded_at` set.
- A `POST` or `DELETE` with no body sends no `content-type`: Fastify answers `400` to an empty body that claims to be JSON.
- The Content-Security-Policy refuses `style` attributes. `VisuallyHidden` sets one; give it a class before its first use.
- Unit coverage skips `layout.tsx` and `page.tsx`, so keep logic out of them.

### Open follow-ups

Known limits. Fix one when a step touches it, or when the owner asks.

Logs:

- The log cleaner (`packages/observability`) takes query strings out of top-level text fields only: a nested object or array is written as it is.
- Logging an error whose `message` is not text (a symbol, or an object with no prototype) makes the log call throw.
- A path still reaches a log through Fastify's "Reply was already sent" warnings and Next.js's "Failed to proxy" line. Errors other than database, mail, and syntax errors are logged with their own message. `next dev` prints page addresses; those with a token only reach its `.next/dev/trace` file.

Security and data:

- The `memberships` `UPDATE` policy (migration 0003) checks only the organization. The API never changes another row, but harden it before treating a membership row as proof of identity, as the `activity_events` actor policy does.
- Responses forwarded from the API get none of the web app's security headers except the API's own `X-Content-Type-Options: nosniff`.
- An organization's name is shown in invitation emails, so its creator can put text or a web address in front of a stranger ([`OPERATIONS.md`](../OPERATIONS.md), "Before the first deployment"). The name refuses control characters, separators, bidi marks, and invisible characters, blank letters included, but two names can still look the same: look-alike letters, joiners and variation selectors inside a name, and a few blank or unseen characters outside Unicode's default-ignorable class (such as the blank Braille pattern) are accepted. No database check backs the rule, the mailer does not check the name again, and a name stored earlier is not checked.
- The invitation email goes out before the limit of 50 waiting invitations is checked, so under many parallel invites the refused ones have already been mailed (a link that leads nowhere) and used the sender's daily quota.
- Three invitations to one address, from any organizations, block a fourth for a day, and the refusal (`invitation_address_limit`) tells the sender that others invited it. Kept by the owner; revisit if it is abused.
- A removed member's open change stream closes within 3 seconds, not at once; it carries only an opaque version.
- `POST /api/auth/sign-in/magic-link` with an invalid email answers in Better Auth's own body (`{ message, code }`), not the standard error body. The sign-in form was not checked for showing that text.
- A check's notes are read by everyone who can see the check, names in them included.
- A write already on its way when its author's role changes still finishes. A download or upload address already given out works up to 5 minutes, also for a member removed in between (an upload then fails at `complete` and leaves bytes in `incoming/`). The owner keeps the 5 minutes.

Behavior:

- While someone is removed, writes in that organization wait, each holding one of the 10 database connections (about 1 s for 8,000 unfinished checkpoints).
- If saving an invitation fails after its email has gone, the link says it is no longer valid.
- Two send failures count toward the invitation limits although nothing went out: a failed TLS handshake, and an address the mail library refuses itself (`nothingSent` in `packages/observability/src/mail-error.ts`).
- `MAIL_FROM` should be a bare address or `Name <address>`. nodemailer 11 (Dependabot #105) sends nothing when the whole value is in quotes or text follows the address, which version 10 let through.
- Completing a checkpoint is not refused while one it depends on is unfinished; the summary only warns.
- Initiatives, workstreams, and checkpoints cannot be deleted. Deleting an initiative must first lock it, or a workstream created at that moment answers `500`.
- A check is marked passed or failed on its own page only, and deleting it removes its review history page.
- Who last changed a record is in the activity history (`GET /v1/orgs/:orgSlug/activity`, owners and operators), and no page shows it.
- A member's role is still changed over a change made meanwhile: the warning covers delivery records only.
- A delete compares when transactions started, so a change that began before the one the page first showed, and was committed after the page was read, is not warned about.
- The web app reads at most 1,000 members. A visitor with one organization is not offered the form for a second; one with several is, on the list at `/orgs`.
- An error in the root layout shows unstyled, and `/health/ready` does not check object storage.
- The design system's `VisuallyHidden` hides with an inline style, which the Content-Security-Policy refuses in a server-rendered page, so its text would show. Nothing uses it; use the `rg-visually-hidden` class.
- A member with no name is listed in the owner and assignee choices as `email (email)`, which a screen reader reads twice.

Tooling:

- `pnpm typecheck` skips `*.test.ts` in `apps/api`, which have type errors.
- `setEdge` in the tenant matrix does not check the answer to its `DELETE`.
- The OpenAPI document says every member may read `GET /activity` (only owners and operators may), and its `servers` entry is the API's port, not the web origin.

### Never verified

Nothing has been deployed ([`OPERATIONS.md`](../OPERATIONS.md) says what that leaves open). Also never tried:

- TLS, HTTP/2, or a real front proxy, CDN, or mail provider.
- A managed database: its owner role's rights and point-in-time recovery.
- Object versioning, and the storage rule that expires unconfirmed uploads after a day.
- More than one API or worker process, an older release on a newer schema, and the deploy order (worker first).
- A real virus scanner in CI, and ClamAV on arm64 (the pinned tag has no image).
- Node 22 on the owner's machine, which has 26.
- A screen reader (the owner's check is pending), and any screen reader but Orca. 200% zoom was checked as a window half as wide in Chromium, not with a browser's zoom control, and no browser but Chromium was driven.
- `services.sh`, the sandbox path of `real-run`: the owner's machine refuses to run it.
- A browser look at the sign-in form's text for a refused email, `NODE_ENV=production` for the API, and a virus scanner during the security review.

## Dependency updates

- **Dependabot** opens weekly update PRs (npm, GitHub Actions, Compose images). It ignores `@types/node` major bumps and PostgreSQL major bumps on purpose. Merge its PRs one at a time after green CI. `@dependabot rebase` is unreliable; use GitHub's **Update branch** button instead.

## Architecture to preserve

Background for the rules in [`AGENTS.md`](../../AGENTS.md) ("Invariants (never break)"), which win if the two ever disagree.

- pnpm/Turborepo monorepo: Next.js web app, Fastify API, and BullMQ worker.
- Shared packages: `domain`, `db`, `contracts`, `design-system`, `config`, and `observability`.
- PostgreSQL is the source of truth; Redis supports queues and cache.
- API resources are versioned REST with Zod validation and OpenAPI contracts.
- Every tenant-owned record has an `organization_id`; authorization is organization-scoped RBAC.
- Workers deliver notifications and SSE updates.
