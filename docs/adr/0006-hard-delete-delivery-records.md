# ADR 0006: Hard-delete delivery records; deactivate memberships

- **Status:** Proposed
- **Date:** 2026-12-03
- **Owners:** @nameless-traveler

## Context

`docs/DATA_MODEL.md` leaves open whether checkpoints are soft-deleted, because deletion affects activity history and dependency edges. Constraints: `activity_events` is append-only and references its subject by `subject_type` and `subject_id` without a foreign key. Risk signals and readiness must be reproducible from authoritative records. Dependency edges must stay acyclic. Tenant isolation relies on every query being scoped; each extra filter is another place to forget one.

## Decision

**Delivery records** (initiatives, workstreams, checkpoints, assignees, edges, readiness checks, decisions): hard delete, with explicit commands.

- A checkpoint that no longer applies moves to a terminal `cancelled` status and stays on the map. Deletion is for records created by mistake.
- Delete is a command restricted to the `owner` and `operator` roles. In one transaction it removes the row, cascades its assignees, dependency edges, and readiness checks, and writes an activity event and an outbox event. The activity payload snapshots the title and parent ids and lists the removed edge ids, so history stays readable without the row.
- Attachments: the metadata row is deleted with the checkpoint and an outbox event asks the worker to remove the object from storage.
- There is no `deleted_at` column on delivery tables. Queries, uniqueness constraints, cycle detection, and risk rules need no "not deleted" filter.

**Memberships**: never deleted. Removing a member sets `removed_at`, so activity history and assignment records keep a valid actor. Re-adding the same user clears it, which fits the unique `(organization_id, user_id)` constraint. Authentication and the request context accept only memberships where `removed_at` is null.

**Users and organizations**: out of scope. RG-003 has no delete flow for either; a future account-deletion or retention policy needs its own ADR.

## Consequences

- Simpler queries and constraints, and fewer chances to leak a deleted row through a missed filter.
- Deletion is not undoable from the application. Mitigations: the `cancelled` status for normal removal, a restricted role, and the activity snapshot. Database backups cover real disasters.
- Cascading edge removal can change the graph, so the delete command must emit edge-removed events for the risk and readiness views to recompute.
- Membership queries need the `removed_at is null` condition. This is the one soft-delete filter in the schema, kept in a single repository function and covered by the harness.

## Alternatives considered

- **Soft delete everywhere (`deleted_at`):** easy to restore, but it leaks into every query, unique index, cycle check, and risk rule, and it keeps stale data that RLS and tests must also account for.
- **Soft delete for checkpoints only:** keeps edges and history intact, but only moves the complexity into the dependency graph, which is the product's core invariant.
- **Hard delete memberships:** orphans or rewrites actor references in activity history.

## Implementation notes

- The `removed_at` column is part of the RG-003 step 1 migration. Delivery tables arrive in RG-005 onward.
- On acceptance, close the soft-versus-hard-delete item in `docs/DATA_MODEL.md` and note the `cancelled` status in the checkpoint status values.
