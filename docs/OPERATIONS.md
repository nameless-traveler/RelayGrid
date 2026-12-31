# Operations

How to deploy, roll back, migrate, back up, recover, and handle an incident. No hosting provider is chosen yet, so this names what any host must provide. Nothing has been deployed: the backup, restore, and production-mode behavior below was tried on a local machine with PostgreSQL 18.

## Before the first deployment

These are gaps in the product. Close them before real users arrive.

- **Error reports and traces have never reached a real Sentry project or collector.**
- **Mail has never gone through a real provider.** Login and TLS were tried against a local server.
- **Decide whether an organization name may hold a web address.** Today it may, and the name is shown in invitation emails, which anyone who creates an organization can send to strangers ([`DECISIONS.md`](DECISIONS.md), "RG-011").

## What runs

| Part           | Start command                                                   | Health (port)                                  |
| -------------- | --------------------------------------------------------------- | ---------------------------------------------- |
| API            | `node apps/api/dist/main.js`                                    | `/health/live`, `/health/ready` (`PORT`, 4000) |
| Worker         | `node apps/worker/dist/main.js`                                 | the same two (`HEALTH_PORT`, 4001)             |
| Web            | `pnpm --filter @relaygrid/web start`                            | the same two (3000)                            |
| PostgreSQL 18  | managed or self-run                                             |                                                |
| Redis          | the worker checks it for readiness and stores nothing in it yet |                                                |
| Object storage | S3-compatible, with bucket CORS and lifecycle rules             |                                                |
| Virus scanner  | ClamAV (`clamd`) over TCP, with 4 GB of memory recommended      | 3310, private                                  |
| Mail           | SMTP                                                            |                                                |

The `pnpm start` scripts of the API and worker need an `.env` file, so on a host that passes settings as environment variables use the `node` commands above.

## Settings

Each `apps/*/.env.example` and `packages/db/.env.example` lists the variables; a process with a missing one exits with code 1 and names it. In production:

- Set `NODE_ENV=production`. With an `https` `AUTH_BASE_URL` the session cookie is then `Secure`, `HttpOnly`, and `SameSite=Lax`.
- `AUTH_BASE_URL` and `WEB_BASE_URL` are the public web address. `API_INTERNAL_URL` is read when the web app is **built**, so moving the API means building the web app again.
- Generate new values for `AUTH_SECRET` (at least 32 characters), the role passwords, and the storage keys, and keep them in the host's secret store. Never use the example values.
- Give the web app `STORAGE_ORIGIN`, the public address of the storage. The browser uploads there.
- Give the API and the worker `SMTP_HOST`, `SMTP_PORT`, and, if the provider wants a login, `SMTP_USER` and `SMTP_PASSWORD` (both or neither). Port 465 uses TLS from the start. Any other port must offer STARTTLS with a certificate the host trusts, or nothing is sent; for a private certificate authority set `NODE_EXTRA_CA_CERTS`.
- Give the API `CLIENT_IP_HEADER`, the header your front proxy puts the client's address in. It does not start in production without it. See "Client addresses" below.
- Give the API **and the worker** `CLAMAV_ADDRESS` (`host:port`), and give the worker the same `S3_*` settings as the API. Neither starts in production without the address. The worker scans; with the address set on the API only, uploads wait. `clamd` has no authentication or encryption, so only the worker may reach it. Keep its signature updates running and its version supported ([end-of-life policy](https://docs.clamav.net/faq/faq-eol.html)).

In front of the apps:

- Terminate TLS, send `Strict-Transport-Security` (the apps do not), and serve over HTTP/2: each open tab holds one change stream.
- Expose only the web app, and only through the front proxy. The API, worker, and scanner ports stay private.
- Run **one API process**. Each process keeps its own rate-limit counts and its own key for the change stream, so with several the limit is multiplied and pages reload more than they need to.
- The apps leave query strings out of their logs. A proxy or CDN in front logs whole addresses by default, sign-in and invitation tokens included: turn query strings off there too, or restrict who reads those logs.

### Client addresses

The sign-in limit (5 requests a minute for each client; an IPv6 client is its /64) counts by the **last** value of `CLIENT_IP_HEADER`. The web app passes headers on as they are, so the front proxy must write the address itself:

- `x-forwarded-for` when the proxy appends the address it saw, as most do;
- or a header the proxy always overwrites, such as `x-real-ip` or your host's own.

A port after the address (`198.51.100.1:5001`, `[2001:db8::1]:5001`) is dropped.

With a second proxy or a CDN in front of the first, use the header that holds the visitor's address; the last `x-forwarded-for` value would be the CDN's, shared by many. If the proxy passes a client's header through, or the web app can be reached around it, a client can pick its own address and is not limited. Check this after every change to what is in front (deploy step 6). Step 6 cannot show a CDN that sends its visitors from a few addresses of its own.

## Database owner

Migrations and backups run as an owner role, never as `relaygrid_app`. The role needs:

- `CREATEROLE`, because the migrations create `relaygrid_app` and `relaygrid_relay`;
- `BYPASSRLS` (or superuser), because every tenant table forces row-level security. Without it `pg_dump` stops with `query would be affected by row-level security policy`.

Check what a provider's owner role has before relying on it: `select rolsuper, rolcreaterole, rolbypassrls from pg_roles where rolname = current_user;`

## Deploy

From a commit on `main` with green CI:

1. `pnpm install --frozen-lockfile`, then `API_INTERNAL_URL=<private API address> pnpm build`.
2. Back up the database (below) if the release has a new file in `packages/db/drizzle`.
3. Migrate, from one place only: `DATABASE_URL=<owner> RUNTIME_ROLE_PASSWORD=<...> RELAY_ROLE_PASSWORD=<...> pnpm db:migrate`.
4. First time, and when `WEB_BASE_URL` or the bucket changes: `node apps/api/dist/attachments/setup-storage.js` with the API's settings. It **replaces** the bucket's CORS and lifecycle rules.
5. Restart the worker, then the API, then the web app: the worker reads what the API writes, so it goes first (an older worker would drop a newer kind of event). On `SIGTERM` the API takes no new connections, answers the requests in hand, and exits; after 25 seconds it exits anyway with code 1. The worker finishes the file it is scanning. Give the host's kill timeout at least 30 seconds. With one API process, requests fail until the new one is ready.
6. Check: `/health/ready` on all three; `GET <web address>/v1/me` without a cookie answers `401` (the web app's own health check does not test the API); sign in and receive the email. Then check the sign-in limit from outside the deployment, the first three commands within a minute of each other.

   Ask for a link seven times, with a made-up address, new each time, in every header that might carry one. The last two answers must be `429`; a `200` there means that a client can choose its address. If something in front answers `403` because of one of these headers, leave that one out.

   ```bash
   for i in 1 2 3 4 5 6 7; do
     a=198.51.100.$i
     curl -s -o /dev/null -w '%{http_code}\n' -H 'content-type: application/json' -H 'origin: <web address>' \
       -H "<CLIENT_IP_HEADER>: $a" -H "x-forwarded-for: $a" -H "forwarded: for=$a" -H "x-real-ip: $a" \
       -H "x-client-ip: $a" -H "true-client-ip: $a" -H "cf-connecting-ip: $a" -H "fly-client-ip: $a" \
       -d '{"email":"<yours>"}' <web address>/api/auth/sign-in/magic-link
   done
   ```

   Then ask once from a second network (a phone on mobile data, for example). It must answer `200`; a `429` means that visitors are being counted as one.

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -H 'content-type: application/json' -H 'origin: <web address>' -d '{"email":"<yours>"}' <web address>/api/auth/sign-in/magic-link
   ```

   Run that command once more, straight away, on the first network. It must answer `429`. A `200` means that the minute had run out, so the second network's answer proved nothing: start again.

   Last, from outside, the web app's and the API's own ports must not answer, or the proxy can be walked around: `curl -m 5 http://<server>:<port>/health/live` must fail to connect for each.

## Migrations

- They only go forward. There are no down migrations.
- All pending migrations run in one transaction, so a failure leaves the database as it was. Nothing stops two runs at once: run one.
- Each migration must work with the release before it, so that the code can be rolled back. Add first (a column that may be null or has a default), deploy the code that uses it, and remove the old form in a later release.

## Roll back

Redeploy the previous commit (steps 1 and 5). Leave the database as it is: the rule above keeps the old code working on it. If a migration broke that rule or damaged data, fix it with a new migration. Restore a backup only when the data cannot be repaired, because everything written since the backup is lost.

## Back up

| What           | How                                                                                                 | Proposed                                      |
| -------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Database       | `pg_dump -Fc --file=<file> "<owner URL>"`, plus the provider's point-in-time recovery if it has one | daily and before each migration, kept 30 days |
| Uploaded files | versioning or replication in the storage provider                                                   | deleted versions kept 30 days                 |
| Secrets        | the host's secret store                                                                             |                                               |

Store backups encrypted, away from the database's host, with access limited to the people who may read all customer data. Redis needs no backup. No schedule exists yet; setting it up is part of the first deployment.

`setup-storage.js` replaces the lifecycle rules, so a rule that expires old file versions has to be added again after running it.

## Restore

Into an **empty** database whose owner is as above. Practice this every few months.

1. Stop the web app, API, and worker.
2. Create the two roles, which a dump does not contain:

   ```sql
   CREATE ROLE relaygrid_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
   CREATE ROLE relaygrid_relay LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
   ```

   On the same server they still exist; skip this step.

3. `pg_restore --exit-on-error --single-transaction --dbname="<owner URL>" <file>`
4. Migrate (deploy step 3). This also sets the role passwords.
5. Sign everyone out, so that sessions ended after the backup do not come back: `delete from sessions; delete from verifications;`
6. Start the apps and run deploy step 6. Compare a few row counts with what you expect.

Expect afterwards: events the worker had not handled at backup time are handled again, so some notifications and emails may repeat. Files uploaded after the backup stay in storage with no record. Files deleted after it have records again but no content unless you recover them in storage.

## Incidents

First write down the time and what is seen. Then limit the harm, fix, and record the cause and the follow-up.

Logs are JSON lines. An error answer carries a `correlationId`; search the API log for it. A request line names the route it matched, not the path, keeping the ids that are UUIDs; `unmatched` matched none.

| Seen                                                     | Check                                                                                                                                                                                                                              |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages show an error, `/v1/*` answers `500` in plain text | the API process and its log                                                                                                                                                                                                        |
| API `/health/ready` is `503`                             | PostgreSQL, and that the `relaygrid_app` password matches                                                                                                                                                                          |
| Worker `/health/ready` is `503`                          | PostgreSQL, Redis, and the `relaygrid_relay` password                                                                                                                                                                              |
| No sign-in email                                         | the mail server and `SMTP_*`; the API log names a refused login or a failed TLS upgrade                                                                                                                                            |
| Sign-in answers `429` for many people                    | `CLIENT_IP_HEADER`: they are being counted as one client. The API log warns when it finds no address                                                                                                                               |
| Notifications or reminders are late                      | the worker's log, and as the owner: `select count(*), min(created_at) from outbox_events where delivered_at is null;`                                                                                                              |
| Files stay "being checked"                               | the worker: running, with `CLAMAV_ADDRESS`, and the scanner loaded and reachable; its log says `Could not scan an upload`. As the owner: `select count(*), min(created_at) from attachments where pending_object_key is not null;` |
| Uploads fail in the browser                              | `STORAGE_ORIGIN`, the bucket's CORS rule, and that storage is served over `https`                                                                                                                                                  |

A reminder email that keeps failing is dropped after a day, and only the worker's log says so.

### Something may be exposed

- **Someone should no longer be in an organization:** an owner removes them on its Members page. They lose access at once.
- **One member's session:** `delete from sessions where user_id = (select id from users where email = '<address>');` as the owner. Their next request answers `401`.
- **Everyone:** set a new `AUTH_SECRET` and restart the API. All sessions stop working.
- **A database role password:** set the new value, run deploy step 3, and restart the API and worker.
- **Storage keys:** replace them at the provider, then restart the API.
- **Owner credentials:** replace them at the provider; they can read every organization.

If another organization's or member's data was shown to someone, keep the logs, find out who and what, and tell the affected customers.
