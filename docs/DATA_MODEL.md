# Relaygrid — Data Model (draft)

> Draft for RG-003 to RG-007. Table names come from `PROJECT_PLAN.md`; columns, enums, and constraints below are proposals to confirm during implementation. Record any change of direction in an ADR.

## Conventions

- Primary keys are UUIDs.
- Every tenant-owned table has `organization_id` (non-null, foreign key to `organizations`), `created_at`, and `updated_at`, except an append-only table, which has no `updated_at`.
- Every list query is organization-scoped, with indexes shaped as `(organization_id, ...)`, and every tenant-owned table has a row-level security policy ([ADR 0004](adr/0004-use-postgresql-row-level-security-as-defense-in-depth.md)).
- A reference from one tenant-owned row to another is a composite foreign key that includes `organization_id` (`(organization_id, initiative_id)` references `initiatives (organization_id, id)`), because foreign-key checks bypass row-level security and this is what keeps a reference inside one organization. The referenced table has a unique `(organization_id, id)`; an optional reference is null in its own column and the pair is then not checked.
- Delivery records are hard-deleted through explicit commands; memberships are deactivated with `removed_at` ([ADR 0006](adr/0006-hard-delete-delivery-records.md)).
- Business mutations write an `outbox_events` row in the same transaction (ADR 0001).
- `activity_events` is append-only: no updates or deletes from application code.
- Risk and readiness summaries are derived from authoritative records, not stored as truth.

## Relationships

```mermaid
erDiagram
  organizations ||--o{ memberships : has
  users ||--o{ memberships : joins
  organizations ||--o{ initiatives : owns
  initiatives ||--o{ workstreams : contains
  workstreams ||--o{ checkpoints : contains
  checkpoints ||--o{ checkpoint_assignees : assigned
  memberships ||--o{ checkpoint_assignees : receives
  checkpoints ||--o{ dependency_edges : "blocks (from)"
  checkpoints ||--o{ dependency_edges : "blocked by (to)"
  checkpoints ||--o{ readiness_checks : gated_by
  initiatives ||--o{ decision_records : tracks
  initiatives ||--o{ risk_signals : surfaces
  organizations ||--o{ activity_events : records
  organizations ||--o{ outbox_events : emits
  memberships ||--o{ notification_deliveries : receives
  checkpoints ||--o{ attachments : has
```

## Tables

### Identity (RG-003)

| Table           | Key columns (proposed)                                   | Notes                                                                                                                            |
| --------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `users`         | `id`, `email` (unique), `name`                           | Global, not tenant-owned. Session tables are owned by Better Auth.                                                               |
| `organizations` | `id`, `name`, `slug` (unique)                            |                                                                                                                                  |
| `memberships`   | `id`, `organization_id`, `user_id`, `role`, `removed_at` | Unique `(organization_id, user_id)`. `role`: owner, operator, contributor, viewer. Active membership means `removed_at` is null. |

### Delivery model (RG-005 to RG-007)

| Table                  | Key columns (proposed)                                                                  | Notes                                                                                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initiatives`          | `organization_id`, `name`, `status`, `start_date`, `due_date`, `owner_membership_id`    | `status`: planned, active, on_hold, completed, cancelled (text with a check; risk is derived, not a status). Dates and owner are optional. Check: `start_date <= due_date`. |
| `workstreams`          | `organization_id`, `initiative_id`, `name`, `owner_membership_id`                       | Deleting an initiative that still has workstreams is refused; the delete command removes them first.                                                                        |
| `checkpoints`          | `organization_id`, `workstream_id`, `title`, `status`, `due_date`, `completed_at`       | Completed and reopened through explicit commands that emit domain events. Dropped checkpoints become `cancelled`, not deleted.                                              |
| `checkpoint_assignees` | `organization_id`, `checkpoint_id`, `membership_id`                                     | Unique `(checkpoint_id, membership_id)`.                                                                                                                                    |
| `dependency_edges`     | `organization_id`, `from_checkpoint_id`, `to_checkpoint_id`                             | Unique pair; check `from <> to`; cycle detection in the domain layer before insert.                                                                                         |
| `readiness_checks`     | `organization_id`, `checkpoint_id`, `title`, `owner_membership_id`, `outcome`           |                                                                                                                                                                             |
| `decision_records`     | `organization_id`, `initiative_id`, `title`, `state`, `owner_membership_id`, `due_date` |                                                                                                                                                                             |
| `risk_signals`         | `organization_id`, `subject_type`, `subject_id`, `kind`, `reason`                       | Deterministic rules only; must link to the source records that caused the signal.                                                                                           |

### Cross-cutting (RG-004, RG-009, RG-010)

| Table                     | Key columns (proposed)                                                                                     | Notes                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activity_events`         | `organization_id`, `actor_membership_id`, `subject_type`, `subject_id`, `type`, `payload` (JSONB)          | Append-only by privilege: the runtime role cannot update, delete, or truncate (the migration owner still can). The actor is required and must be the caller's own active membership, in the same organization. The database sets `id` and `created_at`. `type` is at most 100 characters, `subject_type` at most 50, and the payload at most 16 KiB. `subject_id` has no foreign key, so an event outlives its record (ADR 0006). |
| `outbox_events`           | `id` (bigint), `organization_id`, `actor_user_id`, `type`, `payload` (JSONB), `created_at`, `delivered_at` | Written in the same transaction as the mutation; append-only for the API role ([ADR 0008](adr/0008-outbox-table-relay-access-and-retention.md)).                                                                                                                                                                                                                                                                                  |
| `notification_deliveries` | `organization_id`, `membership_id`, `outbox_event_id`, `channel`, `delivered_at`                           | Unique `(outbox_event_id, membership_id, channel)` enforces at-most-once delivery.                                                                                                                                                                                                                                                                                                                                                |
| `attachments`             | `organization_id`, `checkpoint_id`, `object_key`, `size_bytes`, `content_type`                             | Metadata only; files go straight to object storage via presigned URLs.                                                                                                                                                                                                                                                                                                                                                            |

## Open questions

- Should a dependency edge allow cross-initiative links, or only within one initiative?
- `status` is text with a check constraint (decided with the initiatives table, as for `role`); the same for `outcome`, when it is built, unless a reason appears.
- Whether `risk_signals` are materialized rows or computed at read time. The plan says reproducible from authoritative records, which favors computing or rebuilding them.
