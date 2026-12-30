# ADR 0007: Standard API error body and cursor pagination

- **Status:** Accepted
- **Date:** 2026-12-04
- **Owners:** @nameless-traveler

## Context

RG-003 shipped routes that each answered errors in their own provisional shape, and Fastify's own errors (bad JSON, unknown routes) used a different one. The web app will build forms and error screens on top of this API, and every later feature (RG-005 onwards) adds lists. Both need one convention before they multiply.

Forces: clients should branch on something stable, forms need to know which field is wrong and why, support needs to find a failed request in the logs, and no error may leak another tenant's data, internals, or the rejected value. Lists must stay correct while rows are added, and must not get slower the deeper a client pages.

## Decision

### Error body

Every error from `/v1` routes, including unknown routes and failures raised by the framework, has this body:

```json
{
  "error": {
    "code": "validation_failed",
    "message": "The request is not valid.",
    "correlationId": "4b1c…",
    "fields": [{ "path": "slug", "code": "invalid_format" }]
  }
}
```

- `code` is stable and snake_case. Clients branch on it, never on `message`.
- `message` is for people and is safe to show. It never quotes the rejected value.
- `correlationId` is the request id, also sent as the `x-request-id` header on every response. A caller's `x-request-id` is reused when it is a UUID and replaced otherwise. (Narrowed 2026-12-30 from any short, safe string, which put a caller's text on every log line.)
- `fields` appears only for `validation_failed`. Each entry has a dotted `path` (`$` for the whole body) and a stable `code` taken from the validation library's issue kind (`too_small`, `too_big`, `invalid_type`, `invalid_format`), with refinements reported as `invalid` and a client-sent organization id as `not_allowed`. The web app writes the visible text for each code.
- Routes and guards throw an `ApiError`; one error handler produces the body. Unexpected errors are logged with the correlation id (without query strings or the values of database statements, `packages/observability/src/redact.ts`) and reach the client only as `internal_error` with a generic message. Framework error messages are never forwarded.
- Cross-tenant lookups stay `404`, as in ADR 0005.
- Out of scope: the health endpoints keep their small probe bodies, and `/api/auth/*` keeps Better Auth's own format.

### Pagination

List endpoints use keyset (cursor) pagination.

- Request: `?limit=` (default 25, maximum 100) and `?cursor=` (opaque).
- Response: `{ "items": [...], "nextCursor": "…" | null }`. There is no total count by default; it is slow and wrong as soon as rows change. Add one per endpoint when a screen truly needs it.
- Sort order must be total: the sort column plus `id` as a tie-breaker. The query reads `limit + 1` rows to learn whether another page exists.
- A cursor encodes the last row's sort key as base64url JSON. It is untrusted input: a malformed cursor is `400 validation_failed` on the field `cursor`. It is not signed, because it only picks a position inside a result set that is already limited to the caller's organization. It never carries an organization id.

## Consequences

- One shape for clients and one place to change it; the OpenAPI document (RG-004 step 3) describes it once.
- Forms get per-field reasons without parsing text, and support can trace a report by its correlation id.
- Validation messages are not translated by the API; the web app owns wording and any localization.
- Keyset pagination cannot jump to page N and needs a total order per list. That fits feeds and queues, which is what this product shows.
- Every new route must throw `ApiError` or use `parseRequest`, not hand-build error bodies. The tenant test matrix already fails a route that skips the guards.

## Alternatives considered

- **RFC 9457 `application/problem+json`:** a real standard with tooling, but its fields (`type`, `title`, `detail`, `instance`) do not map to per-field validation reasons without extensions, and we control both the server and the only client. It can be added later as a second representation.
- **Fastify's built-in validation errors:** they expose schema internals and are not stable across versions.
- **Human-readable per-field messages from the API:** simple, but fixes the wording and language in the API and invites echoing values.
- **Offset pagination:** supports page numbers, but skips or repeats rows when data changes between requests and gets slower with depth.
- **A signed cursor:** protects against tampering that has no security effect here, at the cost of key management.

## Implementation notes

- Implemented in RG-004 step 1 (`rg-004/error-envelope`): the error body and `parseRequest` first, then the pagination helpers. Conventions for writing routes are in [`docs/API_CONVENTIONS.md`](../API_CONVENTIONS.md).
- The OpenAPI generation in RG-004 step 3 documents `ErrorBody` and the pagination envelope.
