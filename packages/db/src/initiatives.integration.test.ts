import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database, DatabaseConnection } from './client.js';
import { withContext } from './context.js';
import {
  initiatives,
  memberships,
  organizations,
  users,
  workstreams,
} from './schema.js';
import { createTestDatabase, sqlState, type TestDatabase } from './testing.js';

const INSUFFICIENT_PRIVILEGE = '42501';
const FOREIGN_KEY_VIOLATION = '23503';
const CHECK_VIOLATION = '23514';
// An ON DELETE RESTRICT refusal is reported as restrict_violation (23001) by
// PostgreSQL 18 and as foreign_key_violation (23503) by PostgreSQL 16. Either
// way the foreign key refused the delete, which is what this test checks.
const DELETE_REFUSED = [FOREIGN_KEY_VIOLATION, '23001'];

interface World {
  readonly userId: string;
  readonly organizationId: string;
  readonly membershipId: string;
}

describe('initiatives and workstreams (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let db: Database;

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_delivery_it' });
    owner = database.owner;
    db = database.runtime.db;
  });

  afterAll(async () => {
    await database?.drop();
  });

  /** A user who owns a new organization, created the way the API does it. */
  async function createWorld(label: string): Promise<World> {
    const [user] = await db
      .insert(users)
      .values({ email: `${label}@example.com`, name: label })
      .returning();
    const userId = user!.id;
    const organizationId = randomUUID();

    const membershipId = await withContext(
      db,
      { userId, organizationId },
      async (tx) => {
        await tx
          .insert(organizations)
          .values({ id: organizationId, name: label, slug: label });
        const [membership] = await tx
          .insert(memberships)
          .values({ organizationId, userId, role: 'owner' })
          .returning();

        return membership!.id;
      },
    );

    return { userId, organizationId, membershipId };
  }

  function inContext<T>(
    world: World,
    work: Parameters<typeof withContext<T>>[2],
  ): Promise<T> {
    return withContext(
      db,
      { userId: world.userId, organizationId: world.organizationId },
      work,
    );
  }

  async function createInitiative(
    world: World,
    values: Partial<typeof initiatives.$inferInsert> = {},
  ) {
    const [initiative] = await inContext(world, (tx) =>
      tx
        .insert(initiatives)
        .values({
          organizationId: world.organizationId,
          name: 'Launch',
          ...values,
        })
        .returning(),
    );

    return initiative!;
  }

  describe('initiatives and workstreams', () => {
    it('stores an initiative with a planned status and its owner, and a workstream under it', async () => {
      const world = await createWorld('happy');
      const initiative = await createInitiative(world, {
        ownerMembershipId: world.membershipId,
        startDate: '2027-01-04',
        dueDate: '2027-03-31',
      });

      expect(initiative).toMatchObject({
        status: 'planned',
        startDate: '2027-01-04',
        dueDate: '2027-03-31',
        ownerMembershipId: world.membershipId,
      });

      const [workstream] = await inContext(world, (tx) =>
        tx
          .insert(workstreams)
          .values({
            organizationId: world.organizationId,
            initiativeId: initiative.id,
            name: 'Backend',
          })
          .returning(),
      );

      expect(workstream).toMatchObject({
        initiativeId: initiative.id,
        ownerMembershipId: null,
      });
    });

    it('accepts open-ended and single-day dates', async () => {
      const world = await createWorld('dates-ok');

      await createInitiative(world, { startDate: '2027-02-01' });
      await createInitiative(world, { dueDate: '2027-02-01' });
      await createInitiative(world, {
        startDate: '2027-02-01',
        dueDate: '2027-02-01',
      });
    });

    it.each([
      ['an unknown status', { status: 'paused' as never }],
      [
        'a due date before the start date',
        { startDate: '2027-02-02', dueDate: '2027-02-01' },
      ],
      ['a blank name', { name: '   ' }],
      ['a name of only a tab', { name: '\t' }],
      ['a name of only a newline', { name: '\n' }],
      ['a name longer than 120 characters', { name: 'x'.repeat(121) }],
      [
        'a short name padded to over 120 characters',
        { name: `x${' '.repeat(200)}` },
      ],
    ])('refuses %s', async (_label, values) => {
      const world = await createWorld(`refuse-${randomUUID().slice(0, 8)}`);

      await expect(sqlState(createInitiative(world, values))).resolves.toBe(
        CHECK_VIOLATION,
      );
    });

    it.each([
      ['an empty name', ''],
      ['a name of only a tab', '\t'],
      ['a name longer than 120 characters', 'x'.repeat(121)],
      ['a short name padded to over 120 characters', `x${' '.repeat(200)}`],
    ])('refuses a workstream with %s', async (_label, name) => {
      const world = await createWorld(`bad-stream-${randomUUID().slice(0, 8)}`);
      const initiative = await createInitiative(world);

      await expect(
        sqlState(
          inContext(world, (tx) =>
            tx.insert(workstreams).values({
              organizationId: world.organizationId,
              initiativeId: initiative.id,
              name,
            }),
          ),
        ),
      ).resolves.toBe(CHECK_VIOLATION);
    });

    it('lets an organization change and delete its own rows', async () => {
      const world = await createWorld('own-rows');
      const initiative = await createInitiative(world);
      const [workstream] = await inContext(world, (tx) =>
        tx
          .insert(workstreams)
          .values({
            organizationId: world.organizationId,
            initiativeId: initiative.id,
            name: 'Backend',
          })
          .returning(),
      );

      const [updatedInitiative] = await inContext(world, (tx) =>
        tx
          .update(initiatives)
          .set({ status: 'active', name: 'Renamed' })
          .where(eq(initiatives.id, initiative.id))
          .returning(),
      );
      const [updatedWorkstream] = await inContext(world, (tx) =>
        tx
          .update(workstreams)
          .set({ name: 'Renamed' })
          .where(eq(workstreams.id, workstream!.id))
          .returning(),
      );
      const deletedWorkstream = await inContext(world, (tx) =>
        tx
          .delete(workstreams)
          .where(eq(workstreams.id, workstream!.id))
          .returning(),
      );
      const deletedInitiative = await inContext(world, (tx) =>
        tx
          .delete(initiatives)
          .where(eq(initiatives.id, initiative.id))
          .returning(),
      );

      expect(updatedInitiative).toMatchObject({
        status: 'active',
        name: 'Renamed',
      });
      expect(updatedWorkstream).toMatchObject({ name: 'Renamed' });
      expect(deletedWorkstream).toHaveLength(1);
      expect(deletedInitiative).toHaveLength(1);
    });

    it('refuses to delete an initiative that still has workstreams', async () => {
      const world = await createWorld('delete-parent');
      const initiative = await createInitiative(world);

      await inContext(world, (tx) =>
        tx.insert(workstreams).values({
          organizationId: world.organizationId,
          initiativeId: initiative.id,
          name: 'Backend',
        }),
      );

      expect(DELETE_REFUSED).toContain(
        await sqlState(
          inContext(world, (tx) =>
            tx.delete(initiatives).where(eq(initiatives.id, initiative.id)),
          ),
        ),
      );
      await expect(
        inContext(world, (tx) =>
          tx
            .select()
            .from(initiatives)
            .where(eq(initiatives.id, initiative.id)),
        ),
      ).resolves.toHaveLength(1);
    });
  });

  describe('references cannot cross organizations', () => {
    it("refuses an initiative owned by another organization's member", async () => {
      const mine = await createWorld('own-a');
      const theirs = await createWorld('own-b');

      await expect(
        sqlState(
          createInitiative(mine, { ownerMembershipId: theirs.membershipId }),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it("refuses a workstream under another organization's initiative", async () => {
      const mine = await createWorld('stream-a');
      const theirs = await createWorld('stream-b');
      const theirInitiative = await createInitiative(theirs);

      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(workstreams).values({
              organizationId: mine.organizationId,
              initiativeId: theirInitiative.id,
              name: 'Sneaky',
            }),
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it("refuses a workstream owned by another organization's member", async () => {
      const mine = await createWorld('stream-own-a');
      const theirs = await createWorld('stream-own-b');
      const initiative = await createInitiative(mine);

      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(workstreams).values({
              organizationId: mine.organizationId,
              initiativeId: initiative.id,
              name: 'Sneaky',
              ownerMembershipId: theirs.membershipId,
            }),
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it('refuses to repoint an existing row at another organization', async () => {
      const mine = await createWorld('repoint-a');
      const theirs = await createWorld('repoint-b');
      const myInitiative = await createInitiative(mine);
      const theirInitiative = await createInitiative(theirs);
      const [workstream] = await inContext(mine, (tx) =>
        tx
          .insert(workstreams)
          .values({
            organizationId: mine.organizationId,
            initiativeId: myInitiative.id,
            name: 'Backend',
          })
          .returning(),
      );

      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx
              .update(initiatives)
              .set({ ownerMembershipId: theirs.membershipId })
              .where(eq(initiatives.id, myInitiative.id)),
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx
              .update(workstreams)
              .set({ ownerMembershipId: theirs.membershipId })
              .where(eq(workstreams.id, workstream!.id)),
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx
              .update(workstreams)
              .set({ initiativeId: theirInitiative.id })
              .where(eq(workstreams.id, workstream!.id)),
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it('refuses a reference across organizations even for a role that bypasses row-level security', async () => {
      const mine = await createWorld('owner-a');
      const theirs = await createWorld('owner-b');

      await expect(
        sqlState(
          owner.pool.query(
            `insert into initiatives (organization_id, name, owner_membership_id)
             values ($1, 'Planted', $2)`,
            [mine.organizationId, theirs.membershipId],
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });
  });

  describe('row-level security', () => {
    it('shows each organization only its own rows', async () => {
      const mine = await createWorld('rls-a');
      const theirs = await createWorld('rls-b');
      const myInitiative = await createInitiative(mine, { name: 'Mine' });
      const theirInitiative = await createInitiative(theirs, {
        name: 'Theirs',
      });

      await inContext(theirs, (tx) =>
        tx.insert(workstreams).values({
          organizationId: theirs.organizationId,
          initiativeId: theirInitiative.id,
          name: 'Theirs',
        }),
      );

      const seenInitiatives = await inContext(mine, (tx) =>
        tx.select().from(initiatives),
      );
      const seenWorkstreams = await inContext(mine, (tx) =>
        tx.select().from(workstreams),
      );

      expect(seenInitiatives.map((row) => row.id)).toEqual([myInitiative.id]);
      expect(seenWorkstreams).toEqual([]);
    });

    it("cannot update or delete another organization's rows", async () => {
      const mine = await createWorld('rls-write-a');
      const theirs = await createWorld('rls-write-b');
      const theirInitiative = await createInitiative(theirs, {
        name: 'Theirs',
      });

      const updated = await inContext(mine, (tx) =>
        tx
          .update(initiatives)
          .set({ name: 'Taken over' })
          .where(eq(initiatives.id, theirInitiative.id))
          .returning(),
      );
      const deleted = await inContext(mine, (tx) =>
        tx
          .delete(initiatives)
          .where(eq(initiatives.id, theirInitiative.id))
          .returning(),
      );
      // With no WHERE or RETURNING, PostgreSQL does not apply the SELECT policy,
      // so these two reach the update and delete policies on their own.
      await inContext(mine, (tx) =>
        tx.update(initiatives).set({ name: 'Bulk' }),
      );
      await inContext(mine, (tx) => tx.delete(initiatives));
      const [still] = await inContext(theirs, (tx) =>
        tx
          .select()
          .from(initiatives)
          .where(eq(initiatives.id, theirInitiative.id)),
      );

      expect(updated).toEqual([]);
      expect(deleted).toEqual([]);
      expect(still?.name).toBe('Theirs');
    });

    it('refuses a row for another organization, and moving a row there', async () => {
      const mine = await createWorld('rls-move-a');
      const theirs = await createWorld('rls-move-b');
      const myInitiative = await createInitiative(mine);

      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(initiatives).values({
              organizationId: theirs.organizationId,
              name: 'Planted',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx
              .update(initiatives)
              .set({ organizationId: theirs.organizationId })
              .where(eq(initiatives.id, myInitiative.id)),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      // Again without a WHERE, so only the update policy's WITH CHECK can refuse.
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx
              .update(initiatives)
              .set({ organizationId: theirs.organizationId }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });

    it("applies the same limits to another organization's workstreams", async () => {
      const mine = await createWorld('rls-stream-a');
      const theirs = await createWorld('rls-stream-b');
      const myInitiative = await createInitiative(mine);
      const theirInitiative = await createInitiative(theirs);
      const [theirStream] = await inContext(theirs, (tx) =>
        tx
          .insert(workstreams)
          .values({
            organizationId: theirs.organizationId,
            initiativeId: theirInitiative.id,
            name: 'Theirs',
          })
          .returning(),
      );

      // No WHERE or RETURNING, so each statement meets only its own policy.
      await inContext(mine, (tx) =>
        tx.update(workstreams).set({ name: 'Bulk' }),
      );
      await inContext(mine, (tx) => tx.delete(workstreams));
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(workstreams).values({
              organizationId: theirs.organizationId,
              initiativeId: theirInitiative.id,
              name: 'Planted',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await inContext(mine, (tx) =>
        tx.insert(workstreams).values({
          organizationId: mine.organizationId,
          initiativeId: myInitiative.id,
          name: 'Mine',
        }),
      );
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx
              .update(workstreams)
              .set({ organizationId: theirs.organizationId }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);

      const stillTheirs = await inContext(theirs, (tx) =>
        tx.select().from(workstreams),
      );

      expect(stillTheirs).toEqual([theirStream]);
    });

    it('fails closed without an organization context', async () => {
      const world = await createWorld('rls-none');
      await createInitiative(world);

      const rows = await withContext(db, { userId: world.userId }, (tx) =>
        tx.select().from(initiatives),
      );

      expect(rows).toEqual([]);
      await expect(
        sqlState(
          withContext(db, { userId: world.userId }, (tx) =>
            tx.insert(initiatives).values({
              organizationId: world.organizationId,
              name: 'Nowhere',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });
  });

  describe('privileges of the runtime role', () => {
    it('can change and delete initiatives and workstreams', async () => {
      const result = await owner.pool.query(
        `select
           has_table_privilege('relaygrid_app', 'initiatives', 'UPDATE') as initiatives_update,
           has_table_privilege('relaygrid_app', 'initiatives', 'DELETE') as initiatives_delete,
           has_table_privilege('relaygrid_app', 'workstreams', 'UPDATE') as workstreams_update,
           has_table_privilege('relaygrid_app', 'workstreams', 'DELETE') as workstreams_delete`,
      );

      expect(result.rows[0]).toEqual({
        initiatives_update: true,
        initiatives_delete: true,
        workstreams_update: true,
        workstreams_delete: true,
      });
    });

    it('applies row-level security to both tables, even for their owner', async () => {
      const result = await owner.pool.query(
        `select relname, relrowsecurity, relforcerowsecurity
           from pg_class
          where relname in ('initiatives', 'workstreams')
          order by relname`,
      );

      expect(result.rows).toEqual([
        {
          relname: 'initiatives',
          relrowsecurity: true,
          relforcerowsecurity: true,
        },
        {
          relname: 'workstreams',
          relrowsecurity: true,
          relforcerowsecurity: true,
        },
      ]);
    });
  });
});
