# ADR 0001: Use a transactional outbox for domain events

- **Status:** Accepted
- **Date:** 2026-12-02
- **Owners:** @nameless-traveler

## Context

Relaygrid mutations (completing a checkpoint, recording a decision, changing readiness) must produce notifications, live SSE updates, and activity events. If the API wrote to PostgreSQL and then published to Redis/BullMQ as a separate step, a crash or network failure between the two could lose the event or publish one for a change that never committed.

## Decision

Every business mutation writes its outbox event in the **same database transaction** as the change itself. Workers read pending outbox rows and deliver notifications and SSE updates, marking rows as delivered. PostgreSQL is the source of truth; Redis/BullMQ is a delivery mechanism, not a store of record.

The request flow is: `route → schema/auth → use case → repository/transaction → domain event → outbox`.

## Consequences

- Events are not lost between request completion and delivery.
- Delivery is at-least-once, so consumers must be idempotent. RG-009 requires a notification to be delivered at most once per event and target, even with worker retries.
- Adds an `outbox_events` table, a polling/claiming worker, and a retention/cleanup policy to design in RG-004.
- Slightly higher write latency and more moving parts than publishing directly.

## Alternatives considered

- **Publish to Redis/BullMQ directly after commit:** simpler, but can drop or duplicate events on failure.
- **Publish before commit:** can announce changes that later roll back.
- **Database `LISTEN/NOTIFY` only:** lightweight, but notifications are lost if no listener is connected and offer no retry state.

## Implementation notes

First implemented in RG-004 (transaction helper and outbox persistence pattern). The table shape, how the relay reads across tenants, and retention are settled in [ADR 0008](0008-outbox-table-relay-access-and-retention.md). Update this ADR if the delivery mechanism changes.

Live updates (RG-009 step 6) are not delivered by the worker. The API's `GET /changes` stream asks the database every few seconds and sends an opaque value that differs when the organization's events or the caller's inbox have changed; the page reads the data again through the ordinary routes. Nothing is stored or replayed for it, a client that was away compares one value, and no second authorization path can leak a record. The cost is one short transaction per visible tab per interval, and a member holds at most eight streams in one API process; `LISTEN`/`NOTIFY` or a broker can replace the polling behind the same stream if that grows.
