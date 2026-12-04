import { randomBytes, randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createDatabase,
  type Database,
  type DatabaseConnection,
} from './client.js';
import { withContext } from './context.js';
import {
  runMigrations,
  runtimeRoleName,
  setRuntimeRolePassword,
} from './migrations.js';
import { memberships, organizations, users } from './schema.js';

const baseUrl =
  process.env['DATABASE_URL'] ??
  'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid';
const testDatabaseName = `relaygrid_rls_${randomBytes(6).toString('hex')}`;
// Quotes, a semicolon, and a comment marker: must be stored as plain text.
const runtimePassword = `it's "quoted"; -- not sql`;
// The role is cluster-wide: put the configured password back when done, or an
// API started afterwards could no longer sign in.
const configuredPassword =
  process.env['RUNTIME_ROLE_PASSWORD'] ?? 'relaygrid_app';

const INSUFFICIENT_PRIVILEGE = '42501';

function urlForDatabase(name: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;

  return url.toString();
}

function runtimeUrl(): string {
  const url = new URL(urlForDatabase(testDatabaseName));
  url.username = runtimeRoleName;
  url.password = runtimePassword;

  return url.toString();
}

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

describe('row-level security for the runtime role', () => {
  const admin = new Pool({ connectionString: baseUrl });
  let owner: DatabaseConnection;
  let runtime: DatabaseConnection;
  let db: Database;

  beforeAll(async () => {
    await admin.query(`create database ${testDatabaseName}`);
    owner = createDatabase(urlForDatabase(testDatabaseName));
    await runMigrations(owner.db);
    await setRuntimeRolePassword(owner.pool, runtimePassword);
    runtime = createDatabase(runtimeUrl());
    db = runtime.db;
  });

  afterAll(async () => {
    await runtime?.close();
    await setRuntimeRolePassword(owner.pool, configuredPassword);
    await owner?.close();
    await admin.query(
      `drop database if exists ${testDatabaseName} with (force)`,
    );
    await admin.end();
  });

  async function createUser(email: string): Promise<string> {
    const [user] = await db
      .insert(users)
      .values({ email, name: email })
      .returning();

    return user!.id;
  }

  /** Creates an organization the way the API will: in its own context. */
  async function createOrganization(
    ownerId: string,
    slug: string,
  ): Promise<string> {
    const id = randomUUID();

    await withContext(
      db,
      { userId: ownerId, organizationId: id },
      async (tx) => {
        await tx.insert(organizations).values({ id, name: slug, slug });
        await tx
          .insert(memberships)
          .values({ organizationId: id, userId: ownerId, role: 'owner' });
      },
    );

    return id;
  }

  function addMember(organizationId: string, userId: string) {
    return withContext(db, { organizationId }, (tx) =>
      tx.insert(memberships).values({ organizationId, userId, role: 'viewer' }),
    );
  }

  async function visibleMembershipUsers(
    context: Parameters<typeof withContext>[1],
  ) {
    const rows = await withContext(db, context, (tx) =>
      tx.select({ userId: memberships.userId }).from(memberships),
    );

    return rows.map((row) => row.userId).sort();
  }

  it('connects as a role that cannot bypass row-level security', async () => {
    const role = await owner.pool.query(
      'select rolsuper, rolbypassrls from pg_roles where rolname = $1',
      [runtimeRoleName],
    );

    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });

    const current = await runtime.pool.query('select current_user as name');

    expect(current.rows[0].name).toBe(runtimeRoleName);
  });

  it('returns no rows without a context, even right after one was used', async () => {
    const alice = await createUser('empty-context@example.com');
    const organizationId = await createOrganization(alice, 'empty-context');

    // Same pooled connection: a finished transaction leaves '' behind, which
    // must not turn into a uuid cast error or a leak.
    await withContext(db, { organizationId }, (tx) =>
      tx.select().from(memberships),
    );

    const memberCount = await runtime.pool.query(
      'select count(*)::int as count from memberships',
    );
    const organizationCount = await runtime.pool.query(
      'select count(*)::int as count from organizations',
    );

    expect(memberCount.rows[0].count).toBe(0);
    expect(organizationCount.rows[0].count).toBe(0);
  });

  it('does not leak the context to the next transaction', async () => {
    const alice = await createUser('leak@example.com');
    const organizationId = await createOrganization(alice, 'leak-check');

    await withContext(db, { userId: alice, organizationId }, async () => {});

    const settings = await runtime.pool.query(
      `select coalesce(current_setting('app.user_id', true), '') as user_id,
        coalesce(current_setting('app.organization_id', true), '') as organization_id`,
    );

    expect(settings.rows[0]).toEqual({ user_id: '', organization_id: '' });
  });

  it('shows an organization context only that organization', async () => {
    const alice = await createUser('org-a-owner@example.com');
    const bob = await createUser('org-b-owner@example.com');
    const orgA = await createOrganization(alice, 'iso-org-a');
    const orgB = await createOrganization(bob, 'iso-org-b');

    expect(await visibleMembershipUsers({ organizationId: orgA })).toEqual([
      alice,
    ]);
    expect(await visibleMembershipUsers({ organizationId: orgB })).toEqual([
      bob,
    ]);
  });

  it('lets a user see their own memberships in every organization and nobody else', async () => {
    const carol = await createUser('carol@example.com');
    const dave = await createUser('dave@example.com');
    const orgC = await createOrganization(carol, 'carol-org');
    const orgD = await createOrganization(dave, 'dave-org');

    await addMember(orgD, carol);

    const rows = await withContext(db, { userId: carol }, (tx) =>
      tx
        .select({
          organizationId: memberships.organizationId,
          userId: memberships.userId,
        })
        .from(memberships),
    );

    expect(rows.map((row) => row.organizationId).sort()).toEqual(
      [orgC, orgD].sort(),
    );
    expect(rows.every((row) => row.userId === carol)).toBe(true);
  });

  it('shows organizations to their active members only', async () => {
    const erin = await createUser('erin@example.com');
    const frank = await createUser('frank@example.com');
    const erinOrg = await createOrganization(erin, 'erin-org');
    const frankOrg = await createOrganization(frank, 'frank-org');

    const visible = (userId: string) =>
      withContext(db, { userId }, (tx) =>
        tx.select({ id: organizations.id }).from(organizations),
      );

    expect((await visible(erin)).map((row) => row.id)).toEqual([erinOrg]);
    expect((await visible(frank)).map((row) => row.id)).toEqual([frankOrg]);

    // A removed membership no longer reveals the organization.
    await withContext(db, { organizationId: erinOrg }, (tx) =>
      tx
        .update(memberships)
        .set({ removedAt: new Date() })
        .where(eq(memberships.userId, erin)),
    );

    expect(await visible(erin)).toEqual([]);
  });

  it('refuses writes that reach into another organization', async () => {
    const grace = await createUser('grace@example.com');
    const heidi = await createUser('heidi@example.com');
    const graceOrg = await createOrganization(grace, 'grace-org');
    const heidiOrg = await createOrganization(heidi, 'heidi-org');

    // Inserting a membership into another organization is rejected.
    await expect(
      sqlState(
        withContext(db, { userId: grace, organizationId: graceOrg }, (tx) =>
          tx
            .insert(memberships)
            .values({ organizationId: heidiOrg, userId: grace, role: 'owner' }),
        ),
      ),
    ).resolves.toBe(INSUFFICIENT_PRIVILEGE);

    // A user context alone cannot add anyone to an organization.
    await expect(
      sqlState(
        withContext(db, { userId: grace }, (tx) =>
          tx.insert(memberships).values({
            organizationId: graceOrg,
            userId: heidi,
            role: 'viewer',
          }),
        ),
      ),
    ).resolves.toBe(INSUFFICIENT_PRIVILEGE);

    // Updating another organization's rows silently matches nothing.
    const updated = await withContext(db, { organizationId: graceOrg }, (tx) =>
      tx
        .update(memberships)
        .set({ role: 'viewer' })
        .where(eq(memberships.organizationId, heidiOrg))
        .returning(),
    );

    expect(updated).toEqual([]);
    expect(await visibleMembershipUsers({ organizationId: heidiOrg })).toEqual([
      heidi,
    ]);
  });

  it('refuses to create an organization outside its own context', async () => {
    const ivan = await createUser('ivan@example.com');

    await expect(
      sqlState(
        withContext(db, { userId: ivan, organizationId: randomUUID() }, (tx) =>
          tx
            .insert(organizations)
            .values({ id: randomUUID(), name: 'other', slug: 'mismatched' }),
        ),
      ),
    ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('cannot delete users, organizations, or memberships', async () => {
    const judy = await createUser('judy@example.com');
    const organizationId = await createOrganization(judy, 'judy-org');

    await expect(
      sqlState(
        withContext(db, { userId: judy, organizationId }, (tx) =>
          tx.delete(memberships).where(eq(memberships.userId, judy)),
        ),
      ),
    ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    await expect(
      sqlState(db.delete(users).where(eq(users.id, judy))),
    ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    await expect(
      sqlState(
        withContext(db, { organizationId }, (tx) =>
          tx.delete(organizations).where(eq(organizations.id, organizationId)),
        ),
      ),
    ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('stores a password containing quotes and SQL punctuation verbatim', async () => {
    // beforeAll already logged in with it; a fresh login proves it round-trips.
    const fresh = new Pool({ connectionString: runtimeUrl() });

    try {
      const result = await fresh.query('select current_user as name');

      expect(result.rows[0].name).toBe(runtimeRoleName);
    } finally {
      await fresh.end();
    }
  });
});
