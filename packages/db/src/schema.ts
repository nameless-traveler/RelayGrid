import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  unique,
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
    index('memberships_user_id_idx').on(table.userId),
    check(
      'memberships_role_valid',
      sql`${table.role} in (${sql.raw(membershipRoles.map((role) => `'${role}'`).join(', '))})`,
    ),
  ],
);
