# Relaygrid — API Conventions

How to write a route so it behaves like the others. The decisions behind these rules are in [ADR 0005](adr/0005-select-active-organization-from-url-path.md) (tenant), [ADR 0007](adr/0007-standard-api-error-body-and-cursor-pagination.md) (errors and pagination), and [`TENANT_ISOLATION.md`](TENANT_ISOLATION.md).

## Routes and tenants

- Versioned under `/v1`. Anything that belongs to an organization lives under `/v1/orgs/:orgSlug/...`.
- Register tenant routes inside the scoped plugin in `apps/api/src/organizations/routes.ts`. Its hooks run, in order: the session guard, `requireMember` (membership from the slug), and `rejectClientOrganizationId`. Handlers read `getTenant(request)` and never an organization id from the client.
- Limit an action to some roles with `requireRole(...)` in the route's `preHandler`.
- Add the route to `tenantRouteSpecs` in `apps/api/src/organizations/tenant-isolation.integration.test.ts` with the roles that may call it. Without that, the test run fails.

## Logging

Logs hold internal ids, never tokens, email addresses, or text a caller wrote.

- Make loggers with `createLogger`. It leaves out query strings and the `Host` header, and describes an error from a list of safe fields, so that database values and whatever a library attaches stay out.
- A library whose errors carry personal data is caught where it is called, and something safe is thrown in its place, as `MailError` does for mail.
- Do not log a value a caller sent, a rejected one included.

## Errors

- Throw, do not reply. In a route, guard, or use case: `throw notFound(...)`, `forbidden()`, `unauthenticated()`, `conflict('code', 'message')`, `validationFailed(fields)`, or `new ApiError(status, code, message)` from `apps/api/src/http/errors.ts`. One handler turns it into the standard body.
- Every error body is `{ "error": { "code", "message", "correlationId", "fields"? } }`. The same id is in the `x-request-id` header. A caller may send its own there, as a UUID.
- Clients branch on `code`. `message` is for people and must not include the rejected value, internals, or another tenant's data.
- Anything that is not an `ApiError` or a client error from Fastify becomes `500 internal_error`. The details are logged with the correlation id, not sent.

| Status | `code`                      | When                                                              |
| ------ | --------------------------- | ----------------------------------------------------------------- |
| 400    | `validation_failed`         | The body or query is well formed but invalid; `fields` lists why  |
| 400    | `invalid_request`           | The request could not be parsed (for example malformed JSON)      |
| 401    | `unauthenticated`           | No valid session                                                  |
| 403    | `forbidden`                 | A member whose role does not allow the action                     |
| 404    | `not_found`                 | Unknown route, or an organization or record the caller cannot see |
| 409    | specific, e.g. `slug_taken` | The request clashes with current state                            |
| 413    | `payload_too_large`         | Body over the 1 MB limit                                          |
| 415    | `unsupported_media_type`    | A content type the route does not accept                          |
| 429    | `rate_limited`              | Reserved for rate limiting                                        |
| 500    | `internal_error`            | Unexpected failure                                                |

Not covered: the health endpoints (`/health/*`) keep their probe bodies, and `/api/auth/*` uses Better Auth's own format.

## Contracts

- Request and response shapes are zod schemas in `packages/contracts/src` (`@relaygrid/contracts`), shared with the web app and used to generate the OpenAPI document. Do not define a route's body, query, or response shape inside the API.
- Give every response schema a name with `.meta({ id: '...' })` so the document can reuse it, and a `.describe(...)` on fields whose meaning is not obvious.
- Add the new route's success and error responses to `apps/api/src/contract.integration.test.ts`; it sends real requests and parses each answer with the schema.
- Describe the route in the `operations` list in `packages/contracts/src/openapi.ts` (operation id, tag, request and response schemas, and the errors it can answer), then run `pnpm openapi:generate` and commit `packages/contracts/openapi/v1.json`. `pnpm test` fails when that file is stale or when the API serves a `/v1` route the document lacks; CI also runs `pnpm openapi:check`. Never edit the generated file by hand.
- Breaking changes to a published shape go in a new `/v2` with its own `openapi/v2.json`. Until the first release the document's `info.version` stays at 0.1.0.

## Validation

- Take the zod schema from `@relaygrid/contracts` and call `parseRequest(schema, request.body)` (or `request.query`). It returns the typed value or throws `validation_failed` with one `{ path, code }` entry per invalid field.
- Field codes come from the validation library (`too_small`, `too_big`, `invalid_type`, `invalid_format`), `invalid` for custom refinements, and `not_allowed` for a client-sent organization id. The web app turns codes into visible text.
- Never read `organization_id` from the client. Tenant-owned writes take the organization from `getTenant(request)`.

## Lists and pagination

Lists use keyset (cursor) pagination: `?limit=` (default 25, maximum 100) and `?cursor=` (opaque), answered as `{ "items": [...], "nextCursor": "…" | null }`. `GET /v1/orgs/:orgSlug/members` is the working example.

1. In the route: `const { limit, after } = parsePage(request.query, ['string', 'string'])`. The second argument is the shape of the sort key. A bad `limit` or `cursor` throws `validation_failed`.
2. In the repository: order by a **total** order (the sort columns plus a unique column such as `id` or `email`), start strictly after `after` when it is set, and read `limit + 1` rows. Compare the whole key, not one column: `(name > x) OR (name = x AND email > y)`.
3. Back in the route: `return buildPage(rows, limit, (row) => [row.name, row.email])`. It drops the extra row and builds `nextCursor` from the last row shown.

A cursor only says where to resume. It is not signed and never carries an organization id; the organization still comes from the URL and the membership check. There is no total count by default.

Test a new list with a tie in the sort column that straddles a page boundary, and with an email or id order that contradicts the name order, as `organizations.integration.test.ts` does.

## Changes by two people

An update of a delivery record takes an optional `expected`: the value each changed field had when the caller read it. The repository locks the row, reads it in a second statement ([`row-lock.ts`](../packages/db/src/repositories/row-lock.ts)), compares ([`concurrent-edit.ts`](../packages/db/src/repositories/concurrent-edit.ts)) and answers `409 changed_elsewhere`, naming the fields, when someone else changed one since. Nothing is written then. A list of assignees is merged instead: only what the caller added or removed is applied. A delete that can lose someone's change takes `?unchangedSince=<updatedAt>`, which is compared with the times of the record's history: such a record's `updated_at` comes from `changeTime`, and the history trigger has to stamp its events with it (migration 0027). A new record with an edit form does the same.

## Changing data and emitting events

Every business mutation records a domain event in the same transaction as the change ([ADR 0001](adr/0001-use-transactional-outbox.md), [ADR 0008](adr/0008-outbox-table-relay-access-and-retention.md)). Use `withOutbox` from `@relaygrid/db` in the repository or use case:

```ts
await withOutbox(db, { userId, organizationId }, async (tx, events) => {
  await tx.insert(initiatives).values(...);
  events.record({ type: 'initiative.created', payload: { id } });
});
```

- The change and its events commit together or not at all. If the callback throws or an event cannot be stored, everything is rolled back.
- Name an event `<noun>.<past-tense verb>`: lowercase words joined by dots, at least two. The database enforces the format.
- The organization and actor come from the context, never from the payload. Keep the payload small: ids and the facts a consumer needs, no secrets. Add fields to a payload freely, but never rename or remove one; a breaking change gets a new type.
- Never publish to Redis or anywhere else from inside a use case. The worker's relay delivers events later, at least once, so consumers must be idempotent and must not assume ordering.
- Test the rollback in both directions, as `packages/db/src/outbox.integration.test.ts` does: a failing callback leaves no event, and a failing event leaves no change.
