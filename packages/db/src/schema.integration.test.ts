import { randomBytes } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  checkDatabase,
  createDatabase,
  type DatabaseConnection,
} from './client.js';
import { runMigrations } from './migrations.js';
import { memberships, organizations, users } from './schema.js';

const baseUrl =
  process.env['DATABASE_URL'] ??
  'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid';
const testDatabaseName = `relaygrid_it_${randomBytes(6).toString('hex')}`;

function urlForDatabase(name: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;

  return url.toString();
}

/** Drizzle wraps driver errors, so look through `cause` for the SQLSTATE. */
async function sqlState(operation: Promise<unknown>): Promise<string> {
  try {
    await operation;
  } catch (error) {
    let current: unknown = error;

    while (current && typeof current === 'object') {
      const { code, cause } = current as { code?: unknown; cause?: unknown };

      if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) {
        return code;
      }

      current = cause;
    }

    throw error;
  }

  throw new Error('Expected the statement to fail, but it succeeded.');
}

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const CHECK_VIOLATION = '23514';
// An ON DELETE RESTRICT refusal is reported as restrict_violation (23001) by
// PostgreSQL 18 and as foreign_key_violation (23503) by PostgreSQL 16. Either
// way the foreign key refused the delete, which is what these tests check.
const DELETE_REFUSED = [FOREIGN_KEY_VIOLATION, '23001'];

describe('identity schema', () => {
  const admin = new Pool({ connectionString: baseUrl });
  let connection: DatabaseConnection;

  beforeAll(async () => {
    await admin.query(`create database ${testDatabaseName}`);
    connection = createDatabase(urlForDatabase(testDatabaseName));
    await runMigrations(connection.db);
  });

  afterAll(async () => {
    await connection?.close();
    await admin.query(
      `drop database if exists ${testDatabaseName} with (force)`,
    );
    await admin.end();
  });

  async function createUser(email: string) {
    const [user] = await connection.db
      .insert(users)
      .values({ email, name: email })
      .returning();

    return user!;
  }

  async function createOrganization(slug: string) {
    const [organization] = await connection.db
      .insert(organizations)
      .values({ name: slug, slug })
      .returning();

    return organization!;
  }

  it('answers the readiness probe', async () => {
    await expect(checkDatabase(connection)).resolves.toBeUndefined();
  });

  it('applies migrations repeatedly without changing anything', async () => {
    await runMigrations(connection.db);
    await runMigrations(connection.db);

    const applied = await connection.pool.query(
      'select count(*)::int as count from drizzle.__drizzle_migrations',
    );

    expect(applied.rows[0].count).toBeGreaterThanOrEqual(1);
  });

  it('stores a user, an organization, and an active membership', async () => {
    const user = await createUser('active@example.com');
    const organization = await createOrganization('active-org');

    const [membership] = await connection.db
      .insert(memberships)
      .values({
        organizationId: organization.id,
        userId: user.id,
        role: 'owner',
      })
      .returning();

    expect(membership?.removedAt).toBeNull();
    expect(user.emailVerified).toBe(false);

    const found = await connection.db
      .select()
      .from(memberships)
      .where(eq(memberships.userId, user.id));

    expect(found).toHaveLength(1);
  });

  it('rejects a duplicate email', async () => {
    await createUser('duplicate@example.com');

    await expect(sqlState(createUser('duplicate@example.com'))).resolves.toBe(
      UNIQUE_VIOLATION,
    );
  });

  it.each(['Upper-Case', 'has space', '-leading', 'trailing-', 'a--b', ''])(
    'rejects the invalid slug %j',
    async (slug) => {
      await expect(sqlState(createOrganization(slug))).resolves.toBe(
        CHECK_VIOLATION,
      );
    },
  );

  it('rejects a slug longer than 63 characters and a duplicate slug', async () => {
    await expect(sqlState(createOrganization('a'.repeat(64)))).resolves.toBe(
      CHECK_VIOLATION,
    );

    await createOrganization('taken-slug');
    await expect(sqlState(createOrganization('taken-slug'))).resolves.toBe(
      UNIQUE_VIOLATION,
    );
  });

  it('allows only one membership per user and organization, even after removal', async () => {
    const user = await createUser('removed@example.com');
    const organization = await createOrganization('removed-org');
    const values = {
      organizationId: organization.id,
      userId: user.id,
      role: 'viewer',
    } as const;

    await connection.db
      .insert(memberships)
      .values({ ...values, removedAt: sql`now()` });

    await expect(
      sqlState(connection.db.insert(memberships).values(values)),
    ).resolves.toBe(UNIQUE_VIOLATION);
  });

  it('rejects a role outside the four defined roles', async () => {
    const user = await createUser('role@example.com');
    const organization = await createOrganization('role-org');

    await expect(
      sqlState(
        connection.pool.query(
          'insert into memberships (organization_id, user_id, role) values ($1, $2, $3)',
          [organization.id, user.id, 'admin'],
        ),
      ),
    ).resolves.toBe(CHECK_VIOLATION);
  });

  it('refuses memberships that point at missing rows', async () => {
    const user = await createUser('orphan@example.com');

    await expect(
      sqlState(
        connection.pool.query(
          'insert into memberships (organization_id, user_id, role) values (gen_random_uuid(), $1, $2)',
          [user.id, 'viewer'],
        ),
      ),
    ).resolves.toBe(FOREIGN_KEY_VIOLATION);
  });

  it('refuses to delete a user or organization that has memberships', async () => {
    const user = await createUser('restrict@example.com');
    const organization = await createOrganization('restrict-org');

    await connection.db.insert(memberships).values({
      organizationId: organization.id,
      userId: user.id,
      role: 'contributor',
    });

    expect(DELETE_REFUSED).toContain(
      await sqlState(connection.db.delete(users).where(eq(users.id, user.id))),
    );
    expect(DELETE_REFUSED).toContain(
      await sqlState(
        connection.db
          .delete(organizations)
          .where(eq(organizations.id, organization.id)),
      ),
    );

    // Refused deletes must leave the rows in place.
    const remaining = await connection.db
      .select()
      .from(memberships)
      .where(eq(memberships.userId, user.id));

    expect(remaining).toHaveLength(1);
  });
});
