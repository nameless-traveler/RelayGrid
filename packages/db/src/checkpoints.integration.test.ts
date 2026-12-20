import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database, DatabaseConnection } from './client.js';
import { withContext } from './context.js';
import {
  checkpointAssignees,
  checkpoints,
  dependencyEdges,
  initiatives,
  memberships,
  organizations,
  users,
  workstreams,
} from './schema.js';
import { createTestDatabase, sqlState, type TestDatabase } from './testing.js';

const INSUFFICIENT_PRIVILEGE = '42501';
const UNIQUE_VIOLATION = '23505';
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
  readonly workstreamId: string;
}

type CheckpointRow = typeof checkpoints.$inferSelect;

describe('checkpoints, assignees, and dependency edges (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let db: Database;

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_checkpoints_it' });
    owner = database.owner;
    db = database.runtime.db;
  });

  afterAll(async () => {
    await database?.drop();
  });

  /**
   * A user who owns a new organization, created the way the API does it, with
   * an initiative and one workstream for checkpoints to live in.
   */
  async function createWorld(label: string): Promise<World> {
    const [user] = await db
      .insert(users)
      .values({ email: `${label}@example.com`, name: label })
      .returning();
    const userId = user!.id;
    const organizationId = randomUUID();

    return withContext(db, { userId, organizationId }, async (tx) => {
      await tx
        .insert(organizations)
        .values({ id: organizationId, name: label, slug: label });
      const [membership] = await tx
        .insert(memberships)
        .values({ organizationId, userId, role: 'owner' })
        .returning();
      const [initiative] = await tx
        .insert(initiatives)
        .values({ organizationId, name: 'Launch' })
        .returning();
      const [workstream] = await tx
        .insert(workstreams)
        .values({
          organizationId,
          initiativeId: initiative!.id,
          name: 'Backend',
        })
        .returning();

      return {
        userId,
        organizationId,
        membershipId: membership!.id,
        workstreamId: workstream!.id,
      };
    });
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

  async function createCheckpoint(
    world: World,
    values: Partial<typeof checkpoints.$inferInsert> = {},
  ) {
    const [checkpoint] = await inContext(world, (tx) =>
      tx
        .insert(checkpoints)
        .values({
          organizationId: world.organizationId,
          workstreamId: world.workstreamId,
          title: 'Customs cleared',
          ...values,
        })
        .returning(),
    );

    return checkpoint!;
  }

  function addEdge(world: World, fromId: string, toId: string) {
    return inContext(world, (tx) =>
      tx
        .insert(dependencyEdges)
        .values({
          organizationId: world.organizationId,
          fromCheckpointId: fromId,
          toCheckpointId: toId,
        })
        .returning(),
    );
  }

  function assign(world: World, checkpointId: string, membershipId: string) {
    return inContext(world, (tx) =>
      tx
        .insert(checkpointAssignees)
        .values({
          organizationId: world.organizationId,
          checkpointId,
          membershipId,
        })
        .returning(),
    );
  }

  describe('what the tables store', () => {
    it('stores a checkpoint with defaults, then an assignee and an edge', async () => {
      const world = await createWorld('happy');
      const first = await createCheckpoint(world);
      const second = await createCheckpoint(world, {
        title: 'Berth booked',
        status: 'in_progress',
        dueDate: '2027-02-15',
      });

      expect(first).toMatchObject({
        workstreamId: world.workstreamId,
        status: 'not_started',
        dueDate: null,
        completedAt: null,
      });
      expect(second).toMatchObject({
        status: 'in_progress',
        dueDate: '2027-02-15',
      });

      const [assignee] = await assign(world, first.id, world.membershipId);
      const [edge] = await addEdge(world, first.id, second.id);

      expect(assignee).toMatchObject({
        checkpointId: first.id,
        membershipId: world.membershipId,
      });
      expect(edge).toMatchObject({
        fromCheckpointId: first.id,
        toCheckpointId: second.id,
      });
    });

    it('lets a checkpoint be completed, reopened, and cancelled', async () => {
      const world = await createWorld('lifecycle');
      const checkpoint = await createCheckpoint(world);
      const set = (values: Partial<typeof checkpoints.$inferInsert>) =>
        inContext(world, (tx) =>
          tx
            .update(checkpoints)
            .set(values)
            .where(eq(checkpoints.id, checkpoint.id))
            .returning(),
        );

      const [completed] = await set({
        status: 'completed',
        completedAt: new Date('2027-01-10T09:00:00Z'),
      });
      const [reopened] = await set({
        status: 'in_progress',
        completedAt: null,
      });
      const [cancelled] = await set({ status: 'cancelled' });

      expect(completed?.completedAt).toEqual(new Date('2027-01-10T09:00:00Z'));
      expect(reopened).toMatchObject({
        status: 'in_progress',
        completedAt: null,
      });
      expect(cancelled?.status).toBe('cancelled');
    });
  });

  describe('what the database refuses', () => {
    it('refuses a blank, an over-long, or an unknown title or status', async () => {
      const world = await createWorld('checks');

      for (const title of ['', '   ', 'x'.repeat(121)]) {
        await expect(
          sqlState(createCheckpoint(world, { title })),
        ).resolves.toBe(CHECK_VIOLATION);
      }

      await expect(
        sqlState(
          createCheckpoint(world, {
            status: 'finished' as unknown as 'completed',
          }),
        ),
      ).resolves.toBe(CHECK_VIOLATION);
      await expect(
        createCheckpoint(world, { title: 'x'.repeat(120) }),
      ).resolves.toMatchObject({ status: 'not_started' });
    });

    it('keeps completed_at exactly when the status is completed', async () => {
      const world = await createWorld('completed-at');
      const checkpoint = await createCheckpoint(world);

      await expect(
        sqlState(createCheckpoint(world, { status: 'completed' })),
      ).resolves.toBe(CHECK_VIOLATION);
      await expect(
        sqlState(createCheckpoint(world, { completedAt: new Date() })),
      ).resolves.toBe(CHECK_VIOLATION);
      await expect(
        sqlState(
          inContext(world, (tx) =>
            tx
              .update(checkpoints)
              .set({ status: 'completed' })
              .where(eq(checkpoints.id, checkpoint.id)),
          ),
        ),
      ).resolves.toBe(CHECK_VIOLATION);
      await expect(
        createCheckpoint(world, {
          status: 'completed',
          completedAt: new Date(),
        }),
      ).resolves.toMatchObject({ status: 'completed' });
    });

    it('refuses a dependency on itself, and the same pair twice', async () => {
      const world = await createWorld('edges');
      const a = await createCheckpoint(world, { title: 'A' });
      const b = await createCheckpoint(world, { title: 'B' });

      await expect(sqlState(addEdge(world, a.id, a.id))).resolves.toBe(
        CHECK_VIOLATION,
      );

      await addEdge(world, a.id, b.id);

      await expect(sqlState(addEdge(world, a.id, b.id))).resolves.toBe(
        UNIQUE_VIOLATION,
      );
    });

    it('does not see a cycle, which is the domain layer’s job before the insert', async () => {
      const world = await createWorld('cycle');
      const a = await createCheckpoint(world, { title: 'A' });
      const b = await createCheckpoint(world, { title: 'B' });

      await addEdge(world, a.id, b.id);

      await expect(addEdge(world, b.id, a.id)).resolves.toHaveLength(1);
    });

    it('accepts one checkpoint blocking several, several blocking one, and a diamond', async () => {
      const world = await createWorld('shapes');
      const [a, b, c, d] = [
        await createCheckpoint(world, { title: 'A' }),
        await createCheckpoint(world, { title: 'B' }),
        await createCheckpoint(world, { title: 'C' }),
        await createCheckpoint(world, { title: 'D' }),
      ] as [CheckpointRow, CheckpointRow, CheckpointRow, CheckpointRow];

      // A blocks B and C (fan-out), and B and C both block D (fan-in), so the
      // four edges form a diamond, which is not a cycle.
      for (const [from, to] of [
        [a, b],
        [a, c],
        [b, d],
        [c, d],
      ] as const) {
        await expect(addEdge(world, from.id, to.id)).resolves.toHaveLength(1);
      }

      await expect(
        inContext(world, (tx) => tx.select().from(dependencyEdges)),
      ).resolves.toHaveLength(4);
    });

    it('refuses the same member twice on one checkpoint, but not on two', async () => {
      const world = await createWorld('assignees');
      const a = await createCheckpoint(world, { title: 'A' });
      const b = await createCheckpoint(world, { title: 'B' });

      await assign(world, a.id, world.membershipId);

      await expect(
        sqlState(assign(world, a.id, world.membershipId)),
      ).resolves.toBe(UNIQUE_VIOLATION);
      await expect(
        assign(world, b.id, world.membershipId),
      ).resolves.toHaveLength(1);
    });

    it('refuses to delete what other rows still hang on', async () => {
      const world = await createWorld('delete-parent');
      const withAssignee = await createCheckpoint(world, { title: 'A' });
      const blocked = await createCheckpoint(world, { title: 'B' });
      const blocker = await createCheckpoint(world, { title: 'C' });
      await assign(world, withAssignee.id, world.membershipId);
      await addEdge(world, blocker.id, blocked.id);

      const refused = async (
        work: Parameters<typeof withContext<unknown>>[2],
      ) =>
        expect(DELETE_REFUSED).toContain(
          await sqlState(inContext(world, work)),
        );

      // A workstream whose only checkpoint has nothing on it, a checkpoint with
      // an assignee, and a checkpoint at each end of an edge (neither of those
      // two has an assignee), so each foreign key is the one that refuses.
      const [existing] = await inContext(world, (tx) =>
        tx
          .select()
          .from(workstreams)
          .where(eq(workstreams.id, world.workstreamId)),
      );
      const [lone] = await inContext(world, (tx) =>
        tx
          .insert(workstreams)
          .values({
            organizationId: world.organizationId,
            initiativeId: existing!.initiativeId,
            name: 'Lone',
          })
          .returning(),
      );
      await createCheckpoint(world, {
        workstreamId: lone!.id,
        title: 'Only one',
      });
      await refused((tx) =>
        tx.delete(workstreams).where(eq(workstreams.id, lone!.id)),
      );
      for (const checkpoint of [withAssignee, blocked, blocker]) {
        await refused((tx) =>
          tx.delete(checkpoints).where(eq(checkpoints.id, checkpoint.id)),
        );
      }
      await expect(
        inContext(world, (tx) => tx.select().from(checkpoints)),
      ).resolves.toHaveLength(4);
    });

    it('refuses to delete a member who is still assigned to a checkpoint', async () => {
      const world = await createWorld('delete-member');
      const checkpoint = await createCheckpoint(world);
      await assign(world, checkpoint.id, world.membershipId);

      // The runtime role never deletes memberships, so this is the owner role.
      expect(DELETE_REFUSED).toContain(
        await sqlState(
          owner.pool.query('delete from memberships where id = $1', [
            world.membershipId,
          ]),
        ),
      );
    });

    it('lets an assignee and an edge be deleted, and then the checkpoints', async () => {
      const world = await createWorld('delete-children');
      const a = await createCheckpoint(world, { title: 'A' });
      const b = await createCheckpoint(world, { title: 'B' });
      await assign(world, a.id, world.membershipId);
      await addEdge(world, a.id, b.id);

      await inContext(world, async (tx) => {
        await tx.delete(dependencyEdges);
        await tx.delete(checkpointAssignees);
        await tx.delete(checkpoints);
      });

      await expect(
        inContext(world, (tx) => tx.select().from(checkpoints)),
      ).resolves.toEqual([]);
    });
  });

  describe('references cannot cross organizations', () => {
    it("refuses a checkpoint under another organization's workstream", async () => {
      const mine = await createWorld('ws-a');
      const theirs = await createWorld('ws-b');

      await expect(
        sqlState(createCheckpoint(mine, { workstreamId: theirs.workstreamId })),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it("refuses an assignee who is another organization's member, or on another organization's checkpoint", async () => {
      const mine = await createWorld('as-a');
      const theirs = await createWorld('as-b');
      const myCheckpoint = await createCheckpoint(mine);
      const theirCheckpoint = await createCheckpoint(theirs);

      await expect(
        sqlState(assign(mine, myCheckpoint.id, theirs.membershipId)),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
      await expect(
        sqlState(assign(mine, theirCheckpoint.id, mine.membershipId)),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it("refuses an edge to or from another organization's checkpoint", async () => {
      const mine = await createWorld('edge-a');
      const theirs = await createWorld('edge-b');
      const myCheckpoint = await createCheckpoint(mine);
      const theirCheckpoint = await createCheckpoint(theirs);

      await expect(
        sqlState(addEdge(mine, myCheckpoint.id, theirCheckpoint.id)),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
      await expect(
        sqlState(addEdge(mine, theirCheckpoint.id, myCheckpoint.id)),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it('refuses to repoint an existing checkpoint at another organization', async () => {
      const mine = await createWorld('repoint-a');
      const theirs = await createWorld('repoint-b');
      const checkpoint = await createCheckpoint(mine);

      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx
              .update(checkpoints)
              .set({ workstreamId: theirs.workstreamId })
              .where(eq(checkpoints.id, checkpoint.id)),
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it('refuses a reference across organizations even for a role that bypasses row-level security', async () => {
      const mine = await createWorld('owner-a');
      const theirs = await createWorld('owner-b');
      const myCheckpoint = await createCheckpoint(mine);
      const theirCheckpoint = await createCheckpoint(theirs);

      await expect(
        sqlState(
          owner.pool.query(
            `insert into checkpoints (organization_id, workstream_id, title)
             values ($1, $2, 'Planted')`,
            [mine.organizationId, theirs.workstreamId],
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
      await expect(
        sqlState(
          owner.pool.query(
            `insert into checkpoint_assignees (organization_id, checkpoint_id, membership_id)
             values ($1, $2, $3)`,
            [mine.organizationId, myCheckpoint.id, theirs.membershipId],
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
      await expect(
        sqlState(
          owner.pool.query(
            `insert into dependency_edges (organization_id, from_checkpoint_id, to_checkpoint_id)
             values ($1, $2, $3)`,
            [mine.organizationId, myCheckpoint.id, theirCheckpoint.id],
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });
  });

  describe('row-level security', () => {
    it('shows each organization only its own rows', async () => {
      const mine = await createWorld('rls-a');
      const theirs = await createWorld('rls-b');
      const myCheckpoint = await createCheckpoint(mine, { title: 'Mine' });
      const myOther = await createCheckpoint(mine, { title: 'Mine too' });
      const theirCheckpoint = await createCheckpoint(theirs, {
        title: 'Theirs',
      });
      const theirOther = await createCheckpoint(theirs, {
        title: 'Theirs too',
      });

      await addEdge(mine, myCheckpoint.id, myOther.id);
      await assign(mine, myCheckpoint.id, mine.membershipId);
      await addEdge(theirs, theirCheckpoint.id, theirOther.id);
      await assign(theirs, theirCheckpoint.id, theirs.membershipId);

      const seen = await inContext(mine, async (tx) => ({
        checkpoints: await tx.select().from(checkpoints),
        assignees: await tx.select().from(checkpointAssignees),
        edges: await tx.select().from(dependencyEdges),
      }));

      expect(seen.checkpoints.map((row) => row.id).sort()).toEqual(
        [myCheckpoint.id, myOther.id].sort(),
      );
      expect(seen.assignees.map((row) => row.organizationId)).toEqual([
        mine.organizationId,
      ]);
      expect(seen.edges.map((row) => row.organizationId)).toEqual([
        mine.organizationId,
      ]);
    });

    it("cannot update or delete another organization's rows", async () => {
      const mine = await createWorld('rls-write-a');
      const theirs = await createWorld('rls-write-b');
      const theirCheckpoint = await createCheckpoint(theirs, {
        title: 'Theirs',
      });
      const theirOther = await createCheckpoint(theirs, { title: 'Other' });
      await addEdge(theirs, theirCheckpoint.id, theirOther.id);
      await assign(theirs, theirCheckpoint.id, theirs.membershipId);

      const updated = await inContext(mine, (tx) =>
        tx
          .update(checkpoints)
          .set({ title: 'Taken over' })
          .where(eq(checkpoints.id, theirCheckpoint.id))
          .returning(),
      );
      const deleted = await inContext(mine, async (tx) => [
        ...(await tx
          .delete(dependencyEdges)
          .where(eq(dependencyEdges.fromCheckpointId, theirCheckpoint.id))
          .returning()),
        ...(await tx
          .delete(checkpointAssignees)
          .where(eq(checkpointAssignees.checkpointId, theirCheckpoint.id))
          .returning()),
        ...(await tx
          .delete(checkpoints)
          .where(eq(checkpoints.id, theirCheckpoint.id))
          .returning()),
      ]);
      // With no WHERE or RETURNING, PostgreSQL does not apply the SELECT policy,
      // so these reach the update and delete policies on their own.
      await inContext(mine, async (tx) => {
        await tx.update(checkpoints).set({ title: 'Bulk' });
        await tx.delete(dependencyEdges);
        await tx.delete(checkpointAssignees);
        await tx.delete(checkpoints);
      });
      const still = await inContext(theirs, async (tx) => ({
        checkpoints: await tx.select().from(checkpoints),
        edges: await tx.select().from(dependencyEdges),
        assignees: await tx.select().from(checkpointAssignees),
      }));

      expect(updated).toEqual([]);
      expect(deleted).toEqual([]);
      expect(still.checkpoints.map((row) => row.title).sort()).toEqual([
        'Other',
        'Theirs',
      ]);
      expect(still.edges).toHaveLength(1);
      expect(still.assignees).toHaveLength(1);
    });

    it('refuses a row for another organization, and moving a checkpoint there', async () => {
      const mine = await createWorld('rls-move-a');
      const theirs = await createWorld('rls-move-b');
      const myCheckpoint = await createCheckpoint(mine);
      const theirCheckpoint = await createCheckpoint(theirs);
      const theirOther = await createCheckpoint(theirs, { title: 'Other' });

      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(checkpoints).values({
              organizationId: theirs.organizationId,
              workstreamId: theirs.workstreamId,
              title: 'Planted',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(checkpointAssignees).values({
              organizationId: theirs.organizationId,
              checkpointId: theirCheckpoint.id,
              membershipId: theirs.membershipId,
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(dependencyEdges).values({
              organizationId: theirs.organizationId,
              fromCheckpointId: theirCheckpoint.id,
              toCheckpointId: theirOther.id,
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx
              .update(checkpoints)
              .set({ organizationId: theirs.organizationId })
              .where(eq(checkpoints.id, myCheckpoint.id)),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      // Again without a WHERE, so only the update policy's WITH CHECK can refuse.
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx
              .update(checkpoints)
              .set({ organizationId: theirs.organizationId }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });

    it('fails closed without an organization context', async () => {
      const world = await createWorld('rls-none');
      const a = await createCheckpoint(world, { title: 'A' });
      const b = await createCheckpoint(world, { title: 'B' });
      await addEdge(world, a.id, b.id);
      await assign(world, a.id, world.membershipId);

      const rows = await withContext(
        db,
        { userId: world.userId },
        async (tx) => ({
          checkpoints: await tx.select().from(checkpoints),
          assignees: await tx.select().from(checkpointAssignees),
          edges: await tx.select().from(dependencyEdges),
        }),
      );

      expect(rows).toEqual({ checkpoints: [], assignees: [], edges: [] });
      await expect(
        sqlState(
          withContext(db, { userId: world.userId }, (tx) =>
            tx.insert(checkpoints).values({
              organizationId: world.organizationId,
              workstreamId: world.workstreamId,
              title: 'Nowhere',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });
  });

  describe('privileges of the runtime role', () => {
    it('can change and delete checkpoints but only insert and delete assignees and edges', async () => {
      const result = await owner.pool.query(
        `select
           has_table_privilege('relaygrid_app', 'checkpoints', 'UPDATE') as checkpoints_update,
           has_table_privilege('relaygrid_app', 'checkpoints', 'DELETE') as checkpoints_delete,
           has_table_privilege('relaygrid_app', 'checkpoint_assignees', 'INSERT') as assignees_insert,
           has_table_privilege('relaygrid_app', 'checkpoint_assignees', 'UPDATE') as assignees_update,
           has_table_privilege('relaygrid_app', 'checkpoint_assignees', 'DELETE') as assignees_delete,
           has_table_privilege('relaygrid_app', 'dependency_edges', 'INSERT') as edges_insert,
           has_table_privilege('relaygrid_app', 'dependency_edges', 'UPDATE') as edges_update,
           has_table_privilege('relaygrid_app', 'dependency_edges', 'DELETE') as edges_delete`,
      );

      expect(result.rows[0]).toEqual({
        checkpoints_update: true,
        checkpoints_delete: true,
        assignees_insert: true,
        assignees_update: false,
        assignees_delete: true,
        edges_insert: true,
        edges_update: false,
        edges_delete: true,
      });
    });

    it('cannot repoint an edge or an assignment, which would skip the checks made on insert', async () => {
      const world = await createWorld('no-update');
      const a = await createCheckpoint(world, { title: 'A' });
      const b = await createCheckpoint(world, { title: 'B' });
      const c = await createCheckpoint(world, { title: 'C' });
      const [edge] = await addEdge(world, a.id, b.id);
      const [assignee] = await assign(world, a.id, world.membershipId);

      await expect(
        sqlState(
          inContext(world, (tx) =>
            tx
              .update(dependencyEdges)
              .set({ toCheckpointId: c.id })
              .where(eq(dependencyEdges.id, edge!.id)),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          inContext(world, (tx) =>
            tx
              .update(checkpointAssignees)
              .set({ checkpointId: c.id })
              .where(
                and(
                  eq(checkpointAssignees.id, assignee!.id),
                  eq(checkpointAssignees.organizationId, world.organizationId),
                ),
              ),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });

    it('cannot lock the rows of assignees and edges, because a row lock needs UPDATE', async () => {
      const world = await createWorld('no-lock');

      await expect(
        sqlState(
          inContext(world, (tx) =>
            tx.select().from(dependencyEdges).for('update'),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          inContext(world, (tx) =>
            tx.select().from(checkpointAssignees).for('share'),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        inContext(world, (tx) => tx.select().from(checkpoints).for('update')),
      ).resolves.toEqual([]);
    });

    it('has the indexes the lists and the lookups of a checkpoint rely on', async () => {
      const result = await owner.pool.query(
        `select indexname from pg_indexes
          where indexname in ('checkpoints_workstream_idx',
                              'checkpoint_assignees_membership_idx',
                              'dependency_edges_to_idx')
          order by indexname`,
      );

      expect(result.rows.map((row) => row.indexname)).toEqual([
        'checkpoint_assignees_membership_idx',
        'checkpoints_workstream_idx',
        'dependency_edges_to_idx',
      ]);
    });

    it('applies row-level security to all three tables, even for their owner', async () => {
      const result = await owner.pool.query(
        `select relname, relrowsecurity, relforcerowsecurity
           from pg_class
          where relname in ('checkpoints', 'checkpoint_assignees', 'dependency_edges')
          order by relname`,
      );

      expect(result.rows).toEqual(
        ['checkpoint_assignees', 'checkpoints', 'dependency_edges'].map(
          (relname) => ({
            relname,
            relrowsecurity: true,
            relforcerowsecurity: true,
          }),
        ),
      );
    });
  });
});
