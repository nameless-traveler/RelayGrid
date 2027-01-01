import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const membershipRoles = [
  'owner',
  'operator',
  'contributor',
  'viewer',
] as const;

export type MembershipRole = (typeof membershipRoles)[number];

const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

/**
 * Global identity record. Not tenant-owned: it has no `organization_id`.
 * The shape follows Better Auth's core user fields so RG-003 step 2 can map
 * onto it without reshaping the table.
 */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** The tenant. Slugs are immutable once created (ADR 0005). */
export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      'organizations_slug_format',
      sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${table.slug}) <= 63`,
    ),
  ],
);

/**
 * Links a user to an organization with one role. Memberships are never
 * deleted: removal sets `removed_at` (ADR 0006), and an active membership is
 * one where `removed_at` is null.
 */
export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    role: text('role').$type<MembershipRole>().notNull(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique('memberships_organization_user_unique').on(
      table.organizationId,
      table.userId,
    ),
    // Lets other tenant-owned tables reference a membership together with
    // their own organization, so a reference cannot cross organizations.
    unique('memberships_organization_id_id_unique').on(
      table.organizationId,
      table.id,
    ),
    index('memberships_user_id_idx').on(table.userId),
    check(
      'memberships_role_valid',
      sql`${table.role} in (${sql.raw(membershipRoles.map((role) => `'${role}'`).join(', '))})`,
    ),
  ],
);

/**
 * Better Auth tables (RG-003 step 2). Field names follow Better Auth's core
 * schema so its Drizzle adapter maps onto them with `usePlural`. They are
 * global, not tenant-owned, like `users`.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', {
      withTimezone: true,
    }),
    scope: text('scope'),
    idToken: text('id_token'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('accounts_user_id_idx').on(table.userId)],
);

export const verifications = pgTable(
  'verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('verifications_identifier_idx').on(table.identifier)],
);

/**
 * Names an outbox event: lowercase words joined by dots, at least two
 * (`initiative.created`). The database enforces the same pattern.
 */
export const outboxEventTypePattern = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/** The outbox event that asks for one email; it names a notification. */
export const emailRequested = 'notification.email';

/**
 * Domain events, written in the same transaction as the change that caused
 * them and delivered later by a relay (ADR 0001, ADR 0008). Tenant-owned.
 * The API role can only append: it cannot update or delete events.
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    /** Orders events within one transaction; not a global commit order. */
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    /** Who caused the event; null when the system did. */
    actorUserId: uuid('actor_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    type: text('type').notNull(),
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    /** Set by the relay once the event has been delivered. */
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  },
  (table) => [
    // The relay's work queue: events not yet delivered, oldest first.
    index('outbox_events_pending_idx')
      .on(table.id)
      .where(sql`${table.deliveredAt} is null`),
    index('outbox_events_organization_idx').on(table.organizationId, table.id),
    check(
      'outbox_events_type_format',
      sql`${table.type} ~ ${sql.raw(`'${outboxEventTypePattern.source}'`)}`,
    ),
    check(
      'outbox_events_payload_is_object',
      sql`jsonb_typeof(${table.payload}) = 'object'`,
    ),
  ],
);

export const initiativeStatuses = [
  'planned',
  'active',
  'on_hold',
  'completed',
  'cancelled',
] as const;

export type InitiativeStatus = (typeof initiativeStatuses)[number];

/**
 * A delivery initiative (RG-005). Tenant-owned. Hard-deleted through an
 * explicit command (ADR 0006). Risk is derived from other records, so it is
 * not a status.
 *
 * Every reference to another tenant-owned row carries `organization_id` in a
 * composite foreign key, so the database refuses a row that points into another
 * organization even if a bug skips a check. An owner is optional; the domain
 * layer checks that a named owner is an active member.
 */
export const initiatives = pgTable(
  'initiatives',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    status: text('status')
      .$type<InitiativeStatus>()
      .notNull()
      .default('planned'),
    /** Calendar dates, kept as `YYYY-MM-DD` strings. */
    startDate: date('start_date', { mode: 'string' }),
    dueDate: date('due_date', { mode: 'string' }),
    ownerMembershipId: uuid('owner_membership_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique('initiatives_organization_id_id_unique').on(
      table.organizationId,
      table.id,
    ),
    foreignKey({
      name: 'initiatives_owner_membership_fk',
      columns: [table.organizationId, table.ownerMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
    check(
      'initiatives_name_valid',
      sql`char_length(${table.name}) <= 120 and ${table.name} ~ '[^[:space:]]'`,
    ),
    check(
      'initiatives_status_valid',
      sql`${table.status} in (${sql.raw(initiativeStatuses.map((status) => `'${status}'`).join(', '))})`,
    ),
    check(
      'initiatives_dates_ordered',
      sql`${table.startDate} is null or ${table.dueDate} is null or ${table.startDate} <= ${table.dueDate}`,
    ),
  ],
);

/**
 * A stream of work inside one initiative (RG-005). Tenant-owned. Deleting an
 * initiative that still has workstreams is refused: the delete command removes
 * them first and records each removal (ADR 0006).
 */
export const workstreams = pgTable(
  'workstreams',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    initiativeId: uuid('initiative_id').notNull(),
    name: text('name').notNull(),
    ownerMembershipId: uuid('owner_membership_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique('workstreams_organization_id_id_unique').on(
      table.organizationId,
      table.id,
    ),
    foreignKey({
      name: 'workstreams_initiative_fk',
      columns: [table.organizationId, table.initiativeId],
      foreignColumns: [initiatives.organizationId, initiatives.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'workstreams_owner_membership_fk',
      columns: [table.organizationId, table.ownerMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
    index('workstreams_initiative_idx').on(
      table.organizationId,
      table.initiativeId,
    ),
    check(
      'workstreams_name_valid',
      sql`char_length(${table.name}) <= 120 and ${table.name} ~ '[^[:space:]]'`,
    ),
  ],
);

export const checkpointStatuses = [
  'not_started',
  'in_progress',
  'completed',
  'cancelled',
] as const;

export type CheckpointStatus = (typeof checkpointStatuses)[number];

/**
 * A delivery commitment inside one workstream (RG-006). Tenant-owned. A
 * checkpoint that no longer applies becomes `cancelled`; deleting one is a
 * later command for records made by mistake (ADR 0006), and it removes the
 * assignees and edges first. `completed_at` is set by the complete command and
 * cleared by reopen, so it is present exactly when the status is `completed`.
 */
export const checkpoints = pgTable(
  'checkpoints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    workstreamId: uuid('workstream_id').notNull(),
    title: text('title').notNull(),
    status: text('status')
      .$type<CheckpointStatus>()
      .notNull()
      .default('not_started'),
    /** A calendar date, kept as a `YYYY-MM-DD` string. */
    dueDate: date('due_date', { mode: 'string' }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique('checkpoints_organization_id_id_unique').on(
      table.organizationId,
      table.id,
    ),
    foreignKey({
      name: 'checkpoints_workstream_fk',
      columns: [table.organizationId, table.workstreamId],
      foreignColumns: [workstreams.organizationId, workstreams.id],
    }).onDelete('restrict'),
    index('checkpoints_workstream_idx').on(
      table.organizationId,
      table.workstreamId,
    ),
    check(
      'checkpoints_title_valid',
      sql`char_length(${table.title}) <= 120 and ${table.title} ~ '[^[:space:]]'`,
    ),
    check(
      'checkpoints_status_valid',
      sql`${table.status} in (${sql.raw(checkpointStatuses.map((status) => `'${status}'`).join(', '))})`,
    ),
    check(
      'checkpoints_completed_at_matches_status',
      sql`(${table.status} = 'completed') = (${table.completedAt} is not null)`,
    ),
  ],
);

/**
 * Who is responsible for a checkpoint (RG-006): one row per member, inserted
 * and deleted, never changed, so there is no `updated_at`. The domain layer
 * checks that the member is active; the database keeps the member and the
 * checkpoint in one organization.
 */
export const checkpointAssignees = pgTable(
  'checkpoint_assignees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    checkpointId: uuid('checkpoint_id').notNull(),
    membershipId: uuid('membership_id').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('checkpoint_assignees_pair_unique').on(
      table.organizationId,
      table.checkpointId,
      table.membershipId,
    ),
    foreignKey({
      name: 'checkpoint_assignees_checkpoint_fk',
      columns: [table.organizationId, table.checkpointId],
      foreignColumns: [checkpoints.organizationId, checkpoints.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'checkpoint_assignees_membership_fk',
      columns: [table.organizationId, table.membershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
    index('checkpoint_assignees_membership_idx').on(
      table.organizationId,
      table.membershipId,
    ),
  ],
);

/**
 * "`from` blocks `to`" (RG-006): `to` cannot be finished before `from` is. The
 * pair is unique and a checkpoint never depends on itself; both ends are in
 * the row's organization, but the database cannot see a cycle, so the domain
 * layer rejects one before the insert (under a lock per organization). Rows
 * are inserted and deleted, never changed, so there is no `updated_at`.
 */
export const dependencyEdges = pgTable(
  'dependency_edges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    fromCheckpointId: uuid('from_checkpoint_id').notNull(),
    toCheckpointId: uuid('to_checkpoint_id').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('dependency_edges_pair_unique').on(
      table.organizationId,
      table.fromCheckpointId,
      table.toCheckpointId,
    ),
    foreignKey({
      name: 'dependency_edges_from_fk',
      columns: [table.organizationId, table.fromCheckpointId],
      foreignColumns: [checkpoints.organizationId, checkpoints.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'dependency_edges_to_fk',
      columns: [table.organizationId, table.toCheckpointId],
      foreignColumns: [checkpoints.organizationId, checkpoints.id],
    }).onDelete('restrict'),
    index('dependency_edges_to_idx').on(
      table.organizationId,
      table.toCheckpointId,
    ),
    check(
      'dependency_edges_not_self',
      sql`${table.fromCheckpointId} <> ${table.toCheckpointId}`,
    ),
  ],
);

export const readinessOutcomes = ['pending', 'passed', 'failed'] as const;

export type ReadinessOutcome = (typeof readinessOutcomes)[number];

/**
 * Something that must be verified before a checkpoint is ready (RG-007).
 * Tenant-owned. `outcome` is `pending` until someone records whether the check
 * passed or failed. Deleting a checkpoint that still has checks is refused.
 */
export const readinessChecks = pgTable(
  'readiness_checks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    checkpointId: uuid('checkpoint_id').notNull(),
    title: text('title').notNull(),
    outcome: text('outcome')
      .$type<ReadinessOutcome>()
      .notNull()
      .default('pending'),
    ownerMembershipId: uuid('owner_membership_id'),
    // What the latest pass or fail was recorded against, as typed; reset
    // keeps both.
    testedVersion: text('tested_version'),
    testedNote: text('tested_note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      name: 'readiness_checks_checkpoint_fk',
      columns: [table.organizationId, table.checkpointId],
      foreignColumns: [checkpoints.organizationId, checkpoints.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'readiness_checks_owner_membership_fk',
      columns: [table.organizationId, table.ownerMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
    index('readiness_checks_checkpoint_idx').on(
      table.organizationId,
      table.checkpointId,
    ),
    check(
      'readiness_checks_title_valid',
      sql`char_length(${table.title}) <= 120 and ${table.title} ~ '[^[:space:]]'`,
    ),
    check(
      'readiness_checks_tested_version_valid',
      sql`char_length(${table.testedVersion}) <= 120 and ${table.testedVersion} ~ '[^[:space:]]'`,
    ),
    check(
      'readiness_checks_tested_note_valid',
      sql`char_length(${table.testedNote}) <= 500 and ${table.testedNote} ~ '[^[:space:]]'`,
    ),
    check(
      'readiness_checks_outcome_valid',
      sql`${table.outcome} in (${sql.raw(readinessOutcomes.map((outcome) => `'${outcome}'`).join(', '))})`,
    ),
  ],
);

export const decisionStates = ['open', 'decided', 'cancelled'] as const;

export type DecisionState = (typeof decisionStates)[number];

/**
 * A question an initiative has to settle (RG-007). Tenant-owned. `state` is
 * `open` until the decision is made (`decided`) or no longer needed
 * (`cancelled`). Deleting an initiative that still has decisions is refused.
 */
export const decisionRecords = pgTable(
  'decision_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    initiativeId: uuid('initiative_id').notNull(),
    title: text('title').notNull(),
    state: text('state').$type<DecisionState>().notNull().default('open'),
    ownerMembershipId: uuid('owner_membership_id'),
    /** A calendar date, kept as a `YYYY-MM-DD` string. */
    dueDate: date('due_date', { mode: 'string' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      name: 'decision_records_initiative_fk',
      columns: [table.organizationId, table.initiativeId],
      foreignColumns: [initiatives.organizationId, initiatives.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'decision_records_owner_membership_fk',
      columns: [table.organizationId, table.ownerMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
    index('decision_records_initiative_idx').on(
      table.organizationId,
      table.initiativeId,
    ),
    check(
      'decision_records_title_valid',
      sql`char_length(${table.title}) <= 120 and ${table.title} ~ '[^[:space:]]'`,
    ),
    check(
      'decision_records_state_valid',
      sql`${table.state} in (${sql.raw(decisionStates.map((state) => `'${state}'`).join(', '))})`,
    ),
  ],
);

/** Names what an activity event is about: lowercase words and underscores. */
export const activitySubjectTypePattern = /^[a-z][a-z0-9_]*$/;

/**
 * The audit trail (RG-005). Tenant-owned and append-only: the runtime role can
 * insert and read events but not change or delete them. `subject_id` has no
 * foreign key on purpose, so an event outlives the record it describes
 * (ADR 0006). `type` uses the outbox event naming (`initiative.created`). A
 * trigger sets `id` and `created_at`, so a caller cannot choose where an event
 * sorts or probe another organization's ids. Lengths and the payload size are
 * capped because rows are never pruned. There is no `updated_at`, because an
 * event is never updated.
 */
export const activityEvents = pgTable(
  'activity_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    /**
     * Who acted. Required for now: a system actor needs its own decision, and
     * with it a way to tell a system path from a caller.
     */
    actorMembershipId: uuid('actor_membership_id').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: 'activity_events_actor_membership_fk',
      columns: [table.organizationId, table.actorMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
    index('activity_events_organization_idx').on(
      table.organizationId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index('activity_events_subject_idx').on(
      table.organizationId,
      table.subjectType,
      table.subjectId,
      table.createdAt.desc(),
    ),
    check(
      'activity_events_subject_type_format',
      sql`${table.subjectType} ~ ${sql.raw(`'${activitySubjectTypePattern.source}'`)}`,
    ),
    check(
      'activity_events_type_format',
      sql`${table.type} ~ ${sql.raw(`'${outboxEventTypePattern.source}'`)}`,
    ),
    check(
      'activity_events_lengths',
      sql`char_length(${table.type}) <= 100 and char_length(${table.subjectType}) <= 50`,
    ),
    check(
      'activity_events_payload_size',
      sql`octet_length(${table.payload}::text) <= 16384`,
    ),
    check(
      'activity_events_payload_is_object',
      sql`jsonb_typeof(${table.payload}) = 'object'`,
    ),
  ],
);

export const notificationChannels = ['in_app', 'email'] as const;
export type NotificationChannel = (typeof notificationChannels)[number];

/** Why a member was told: what makes the record concern them. */
export const notificationReasons = [
  'assigned',
  'owner',
  'blocker_finished',
  'unassigned',
  'no_longer_owner',
  'blocker_cancelled',
] as const;
export type NotificationReason = (typeof notificationReasons)[number];

export const notificationSubjects = [
  'checkpoint',
  'readiness_check',
  'decision',
] as const;
export type NotificationSubject = (typeof notificationSubjects)[number];

const oneOf = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * One notification of one member about one event, on one channel (RG-009).
 * Written by the worker only. The unique key makes redelivery of an event
 * harmless. It holds no copy of the record and no foreign key to the event,
 * which is deleted after its retention.
 */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    membershipId: uuid('membership_id').notNull(),
    outboxEventId: bigint('outbox_event_id', { mode: 'number' }).notNull(),
    channel: text('channel').$type<NotificationChannel>().notNull(),
    eventType: text('event_type').notNull(),
    reason: text('reason').$type<NotificationReason>().notNull(),
    subjectType: text('subject_type').$type<NotificationSubject>().notNull(),
    subjectId: uuid('subject_id').notNull(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Null until its member marks it read. */
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (table) => [
    unique('notification_deliveries_once').on(
      table.outboxEventId,
      table.membershipId,
      table.channel,
    ),
    foreignKey({
      name: 'notification_deliveries_membership_fk',
      columns: [table.organizationId, table.membershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
    index('notification_deliveries_member_idx').on(
      table.organizationId,
      table.membershipId,
      table.deliveredAt,
      table.id,
    ),
    check(
      'notification_deliveries_channel_valid',
      sql`${table.channel} in (${oneOf(notificationChannels)})`,
    ),
    check(
      'notification_deliveries_reason_valid',
      sql`${table.reason} in (${oneOf(notificationReasons)})`,
    ),
    check(
      'notification_deliveries_subject_valid',
      sql`${table.subjectType} in (${oneOf(notificationSubjects)})`,
    ),
  ],
);

/**
 * Which notifications a member wants in their inbox. No row means all of them.
 */
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    membershipId: uuid('membership_id').notNull(),
    assigned: boolean('assigned').notNull().default(true),
    owner: boolean('owner').notNull().default(true),
    blockerFinished: boolean('blocker_finished').notNull().default(true),
    /** Whether the three are also emailed. Off until the member turns it on. */
    email: boolean('email').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.membershipId] }),
    foreignKey({
      name: 'notification_preferences_membership_fk',
      columns: [table.organizationId, table.membershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
  ],
);

/** The values of the database check on `attachments.content_type`. */
export const attachmentContentTypeValues = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;

/**
 * A file attached to a checkpoint (RG-010): what is known about it, not the
 * file, which lives in object storage. `uploadedAt` is null until the upload
 * has been confirmed, and until then nobody sees it. Tenant-owned.
 */
export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    checkpointId: uuid('checkpoint_id').notNull(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    /** Who uploaded it, kept after the member is removed. */
    uploadedByMembershipId: uuid('uploaded_by_membership_id').notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
    /** Where the confirmed file is; no upload address can write it. */
    objectKey: text('object_key'),
    /** The copy the worker has yet to scan; nobody downloads from here. */
    pendingObjectKey: text('pending_object_key'),
    /** When the virus scan found a threat. The bytes are deleted. */
    refusedAt: timestamp('refused_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: 'attachments_checkpoint_fk',
      columns: [table.organizationId, table.checkpointId],
      foreignColumns: [checkpoints.organizationId, checkpoints.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attachments_uploader_membership_fk',
      columns: [table.organizationId, table.uploadedByMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
    index('attachments_checkpoint_idx').on(
      table.organizationId,
      table.checkpointId,
    ),
    check(
      'attachments_confirmed_has_object',
      sql`(${table.uploadedAt} is null) = (${table.objectKey} is null)`,
    ),
    // Confirmed, waiting for the scan, or refused: one at most.
    check(
      'attachments_one_state',
      sql`num_nonnulls(${table.uploadedAt}, ${table.pendingObjectKey}, ${table.refusedAt}) <= 1`,
    ),
    check(
      'attachments_file_name_valid',
      sql`char_length(${table.fileName}) <= 200 and ${table.fileName} ~ '[^[:space:]]'`,
    ),
    check(
      'attachments_content_type_valid',
      sql`${table.contentType} in (${sql.raw(attachmentContentTypeValues.map((type) => `'${type}'`).join(', '))})`,
    ),
    check(
      'attachments_size_valid',
      sql`${table.sizeBytes} between 1 and 10485760`,
    ),
  ],
);

/**
 * An invitation to join an organization (RG-011). Only a hash of its token is
 * stored; the token itself is in the email and nowhere else. It waits until it
 * is accepted or withdrawn, and can be accepted only before `expiresAt`.
 * Tenant-owned; rows are never deleted.
 */
export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    /** Lower case. */
    email: text('email').notNull(),
    role: text('role').$type<MembershipRole>().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    invitedByMembershipId: uuid('invited_by_membership_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      name: 'invitations_inviter_membership_fk',
      columns: [table.organizationId, table.invitedByMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('restrict'),
    // One waiting invitation for an address: a new one replaces it.
    uniqueIndex('invitations_one_waiting')
      .on(table.organizationId, table.email)
      .where(sql`${table.acceptedAt} is null and ${table.withdrawnAt} is null`),
    check(
      'invitations_email_lower',
      sql`${table.email} = lower(${table.email})`,
    ),
    check(
      'invitations_role_valid',
      sql`${table.role} in (${sql.raw(membershipRoles.map((role) => `'${role}'`).join(', '))})`,
    ),
    check(
      'invitations_one_end',
      sql`num_nonnulls(${table.acceptedAt}, ${table.withdrawnAt}) <= 1`,
    ),
  ],
);

/**
 * One row for each invitation email of the last day, to limit them across
 * organizations. Not tenant-owned, and the runtime role cannot read or write
 * it: only `claim_invitation_email` does (see the migration).
 */
export const invitationEmails = pgTable(
  'invitation_emails',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    senderUserId: uuid('sender_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    addressHash: text('address_hash').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('invitation_emails_sender_idx').on(table.senderUserId),
    index('invitation_emails_address_idx').on(table.addressHash),
    index('invitation_emails_sent_at_idx').on(table.sentAt),
  ],
);
