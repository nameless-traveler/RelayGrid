# ADR 0008: Outbox table, relay access, and retention

- **Status:** Accepted
- **Date:** 2026-12-04
- **Owners:** @nameless-traveler

## Context

[ADR 0001](0001-use-transactional-outbox.md) decided that every business mutation writes its event in the same transaction and that a relay delivers it later, but left three things to RG-004: the shape of the table, how a relay can read events across organizations while row-level security ([ADR 0004](0004-use-postgresql-row-level-security-as-defense-in-depth.md)) hides other tenants from the API role, and how long events are kept.

Forces: an event must never be lost or announced for a change that rolled back; one tenant must never see or forge another's events; the API should not be able to rewrite history; and the relay needs just enough access to do its job and no more.

## Decision

### Table

`outbox_events` has `id` (bigint identity), `organization_id`, `actor_user_id` (null when the system caused it), `type`, `payload` (JSONB object), `created_at`, and `delivered_at`.

- `id` orders events within one transaction. It is not a global commit order: concurrent transactions can commit out of id order, so consumers must not rely on one.
- `type` is lowercase words joined by dots, at least two, such as `initiative.created` (noun, then past-tense verb). A database check enforces it. A payload is a contract: add fields, never rename or remove them; a breaking change gets a new type.
- Payloads stay small and carry ids and the facts consumers need, not secrets.
- A partial index on `id where delivered_at is null` is the relay's queue.

### Writing

Use cases call `withOutbox(db, { userId, organizationId }, (tx, events) => …)`. It runs the callback in one tenant transaction and writes the recorded events in that same transaction, stamped with the context's organization and user. If the callback throws or an event cannot be stored, the change rolls back with it. Nothing publishes an event anywhere else from inside a use case.

### Access

- The API role can read events of the organization in its context and insert events for it, and nothing else: it has no `UPDATE` or `DELETE` privilege on the table, and an event's actor must be the user the context names.
- The relay, when it is built, connects as its own narrow login role, `relaygrid_relay`, with policies on `outbox_events` only: read undelivered events across organizations, set `delivered_at`, and delete delivered events past retention. It claims batches with `FOR UPDATE SKIP LOCKED` on the pending index.
- Handling an event runs under the tenant context of the event's organization (`withContext({ organizationId })` as the runtime role), so anything the relay reads while delivering is limited to that organization by row-level security.

### Delivery and retention

- Delivery is at-least-once. A consumer must be idempotent; notification delivery already is, through a unique key on event, member, and channel (RG-009).
- Delivered events are deleted after 14 days by the relay. Undelivered events are never deleted automatically; the age of the oldest one is the signal to alert on.

## Consequences

- The "lost or phantom event" failure modes of publishing after or before commit are gone, and the tests prove the rollback in both directions.
- A bug in a route cannot read, forge, or alter another tenant's events, or rewrite the log: row-level security and privileges say so independently.
- A second database role and connection string will be needed when the relay ships.
- The table grows with every mutation until the relay's cleanup exists; it is small and indexed, and nothing is running it yet.
- Consumers cannot assume ordering between organizations, or between transactions of one organization.

## Alternatives considered

- **uuid primary key:** consistent with other tables, but not sortable by insertion and bigger to index. The id is internal, so a bigint identity is simpler for a work queue.
- **One role with a session flag that lets the relay see everything:** the flag could be set by any code path, which defeats defense in depth. A separate role cannot be reached from request code.
- **A `SECURITY DEFINER` function that claims events:** keeps privileges narrow too, but hides the access rule inside SQL and is harder to test. It remains an option if a second login role proves awkward on the production host.
- **Letting the API mark events delivered:** it would let a request handler tamper with delivery state.
- **An enum or table of event types:** every new type would need a migration. A format check gives most of the safety without it.

## Implementation notes

- Implemented in RG-004 step 2 (`rg-004/outbox`): the table, its policies, privileges, and `withOutbox`, first used by `OrganizationRepository.create`, which records `organization.created`.
- The relay, its role, claiming, and retention were built in RG-009 step 3 (`rg-009/outbox-relay`): it runs in the worker, looks every 2 seconds, and prunes once an hour. The claim's transaction stays open while the batch is handled, and an event whose handling fails stays pending without holding up later ones.
- Events that were pending when the relay's migration ran were marked delivered, so members were not notified of older history.
- Still not built: anything that publishes to Redis or a queue.
