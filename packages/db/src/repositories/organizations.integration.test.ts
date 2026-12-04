import { randomBytes } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase, type DatabaseConnection } from '../client.js';
import { withContext } from '../context.js';
import {
  runMigrations,
  runtimeRoleName,
  setRuntimeRolePassword,
} from '../migrations.js';
import { memberships, users } from '../schema.js';

import {
  createOrganizationRepository,
  type OrganizationRepository,
} from './organizations.js';

const baseUrl =
  process.env['DATABASE_URL'] ??
  'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid';
const testDatabaseName = `relaygrid_org_it_${randomBytes(6).toString('hex')}`;
const runtimePassword = 'organization-repository-test';

function urlForDatabase(name: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;

  return url.toString();
}

describe('organization repository (as the runtime role)', () => {
  const admin = new Pool({ connectionString: baseUrl });
  let owner: DatabaseConnection;
  let runtime: DatabaseConnection;
  let repository: OrganizationRepository;

  beforeAll(async () => {
    await admin.query(`create database ${testDatabaseName}`);
    owner = createDatabase(urlForDatabase(testDatabaseName));
    await runMigrations(owner.db);
    await setRuntimeRolePassword(owner.pool, runtimePassword);

    const runtimeUrl = new URL(urlForDatabase(testDatabaseName));
    runtimeUrl.username = runtimeRoleName;
    runtimeUrl.password = runtimePassword;
    runtime = createDatabase(runtimeUrl.toString());
    repository = createOrganizationRepository(runtime.db);
  });

  afterAll(async () => {
    await runtime?.close();
    await owner?.close();
    await admin.query(
      `drop database if exists ${testDatabaseName} with (force)`,
    );
    await admin.end();
  });

  async function createUser(email: string): Promise<string> {
    const [user] = await runtime.db
      .insert(users)
      .values({ email, name: email })
      .returning();

    return user!.id;
  }

  it('creates an organization and makes the creator its owner', async () => {
    const userId = await createUser('creator@example.com');

    const result = await repository.create(userId, {
      name: 'Acme Logistics',
      slug: 'acme-logistics',
    });

    expect(result).toMatchObject({
      ok: true,
      organization: {
        name: 'Acme Logistics',
        slug: 'acme-logistics',
        role: 'owner',
      },
    });

    const stored = await withContext(runtime.db, { userId }, (tx) =>
      tx.select().from(memberships).where(eq(memberships.userId, userId)),
    );

    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ role: 'owner', removedAt: null });
  });

  it('reports a taken slug and leaves nothing behind', async () => {
    const first = await createUser('first@example.com');
    const second = await createUser('second@example.com');

    await repository.create(first, { name: 'First', slug: 'contested' });
    const result = await repository.create(second, {
      name: 'Second',
      slug: 'contested',
    });

    expect(result).toEqual({ ok: false, reason: 'slug_taken' });
    // The failed attempt rolled back: no organization or membership remains.
    expect(await repository.listForUser(second)).toEqual([]);

    const leftovers = await owner.pool.query(
      'select count(*)::int as count from memberships where user_id = $1',
      [second],
    );

    expect(leftovers.rows[0].count).toBe(0);
  });

  it('lists only my active organizations, by name', async () => {
    const me = await createUser('lister@example.com');
    const other = await createUser('other@example.com');

    await repository.create(me, { name: 'Zeta', slug: 'list-zeta' });
    await repository.create(me, { name: 'Alpha', slug: 'list-alpha' });
    await repository.create(other, { name: 'Not Mine', slug: 'list-other' });

    const listed = await repository.listForUser(me);

    expect(listed.map((organization) => organization.name)).toEqual([
      'Alpha',
      'Zeta',
    ]);
    expect(listed.every((organization) => organization.role === 'owner')).toBe(
      true,
    );
  });

  it('omits organizations I was removed from', async () => {
    const me = await createUser('removed@example.com');
    const created = await repository.create(me, {
      name: 'Gone',
      slug: 'removed-org',
    });
    const organizationId = created.ok ? created.organization.id : '';

    await withContext(runtime.db, { organizationId }, (tx) =>
      tx
        .update(memberships)
        .set({ removedAt: new Date() })
        .where(eq(memberships.userId, me)),
    );

    expect(await repository.listForUser(me)).toEqual([]);

    // The organization row itself is untouched.
    const stillThere = await owner.pool.query(
      'select count(*)::int as count from organizations where id = $1',
      [organizationId],
    );

    expect(stillThere.rows[0].count).toBe(1);
  });
});
