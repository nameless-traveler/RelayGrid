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

Besides the invariants in [`AGENTS.md`](../../AGENTS.md) and [`API_CONVENTIONS.md`](../API_CONVENTIONS.md), these can be broken without noticing.

- Take `lockMembership` first in a transaction: exclusive to change members or roles, shared to name one or to reopen finished work. A new kind of record that names a member also goes into `unfinished-work.ts` and `stillNamed` (`members.ts`).
- A row lock is its own statement (`lockRow`): a locked read that joins an owner reads none when it had to wait for a change of owner.
- `now()` is when a transaction began, not when it wrote. A delete compares the times of a check or a decision, so the database sets their `updated_at` and history times once the row is locked (migration 0027). Another record that a delete compares needs the same triggers.
- A filter must not reveal what `organizations/privacy.ts` masks.
- A request that changes nothing writes nothing, and activity and event payloads hold no personal data.
- A new kind of event notifies nobody until a rule in `packages/domain/src/notifications.ts` names it.
- Who lost work is read from the history row an update event names (`activityId`), since events name no user. A write that takes work from someone needs such an event to be noticed; removing a member records none, so it notifies nobody, as agreed.
- Never sign a `PUT` for a confirmed file, and list and serve only files with `uploaded_at` set.
- A `POST` or `DELETE` with no body sends no `content-type`: Fastify answers `400` to an empty JSON body.
- The Content-Security-Policy refuses `style` attributes, so hide text with the class `rg-visually-hidden`: the design system's `VisuallyHidden` sets a style, and its text would show.

### Open follow-ups

Known limits. Fix one when a step touches it, or when the owner asks.

Logs:

- The log cleaner (`packages/observability`) takes query strings out of top-level text fields only: nested objects and arrays are written as they are.
- Logging an error whose `message` is not text (a symbol, an object with no prototype) makes the log call throw.
- A path can still reach a log through Fastify's "Reply was already sent" warning, Next.js's "Failed to proxy" line, or an error's own message. `next dev` keeps token addresses in `.next/dev/trace`.

Security and data:

- The `memberships` `UPDATE` policy (migration 0003) checks only the organization. Harden it before treating a membership row as proof of identity.
- Answers forwarded from the API carry none of the web app's security headers, only the API's `nosniff`.
- An organization name can still deceive in an email: look-alike letters, joiners inside a name, a few blank characters (U+2800). Only the request schema checks it.
- Invitations: an email refused by the cap of 50 waiting, or whose save fails, has already gone, with a dead link. A failed TLS handshake, or an address the mail library refuses, still counts toward the limits. The address limit's refusal tells a sender that others invited it.
- `MAIL_FROM` must be a bare address or `Name <address>`: nodemailer sends nothing if it is quoted as a whole or has text after it.
- A check's notes are read by everyone who sees the check, names in them included.
- A write already on its way when its author's role changes still finishes. A removed member's change stream takes up to 3 seconds to close, and an upload to an address they already had leaves bytes in `incoming/`.
- The sign-in API answers an invalid email in Better Auth's own error body.

Behavior:

- While someone is removed, writes in that organization wait, each holding one of the 10 database connections (about 1 s for 8,000 unfinished checkpoints).
- If the worker is behind, a blocker reopened before it gets there is still announced as finished or cancelled, and a dependency removed by then announces neither.
- Nothing deletes an initiative yet. Whatever does must lock it first, or a workstream created at that moment answers `500`.
- An initiative or a workstream sent its own owner's id in capital letters writes a history row, as if the owner had changed.
- The warning about someone else's change does not cover a member's role. No page shows who last changed a record (`GET /v1/orgs/:orgSlug/activity` has it).
- The web app reads at most 1,000 members, offers a visitor with one organization no form for a second, and lists a member with no name as `email (email)`.
- An error in the root layout shows unstyled, and `/health/ready` does not check object storage.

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
- `NODE_ENV=production` for the API, a real virus scanner in CI, and ClamAV on arm64 (the pinned tag has no image).
- Node 22 on the owner's machine, which has 26.
- A screen reader (the owner's check is pending), a browser's own zoom (200% was a narrower window), and any browser but Chromium.
- In a browser: the paging links of lists other than initiatives, and the sign-in form's text for a refused email.
- `services.sh` as a whole, the sandbox path of `real-run`: it must not run on the owner's machine.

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
