import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database, DatabaseConnection } from './client.js';
import { withContext } from './context.js';
import {
  checkpoints,
  decisionRecords,
  decisionStates,
  initiatives,
  memberships,
  organizations,
  readinessChecks,
  readinessOutcomes,
  users,
  workstreams,
} from './schema.js';
import { createTestDatabase, sqlState, type TestDatabase } from './testing.js';

const INSUFFICIENT_PRIVILEGE = '42501';
const FOREIGN_KEY_VIOLATION = '23503';
const CHECK_VIOLATION = '23514';
// PostgreSQL 18 reports an ON DELETE RESTRICT refusal as restrict_violation,
// PostgreSQL 16 as foreign_key_violation.
const DELETE_REFUSED = [FOREIGN_KEY_VIOLATION, '23001'];

interface World {
  readonly userId: string;
  readonly organizationId: string;
  readonly membershipId: string;
  readonly initiativeId: string;
  readonly checkpointId: string;
}

describe('readiness checks and decision records (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let db: Database;

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_readiness_it' });
    owner = database.owner;
    db = database.runtime.db;
  });

  afterAll(async () => {
    await database?.drop();
  });

  /** A new organization with its owner, an initiative, and one checkpoint. */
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
      const [checkpoint] = await tx
        .insert(checkpoints)
        .values({
          organizationId,
          workstreamId: workstream!.id,
          title: 'Customs cleared',
        })
        .returning();

      return {
        userId,
        organizationId,
        membershipId: membership!.id,
        initiativeId: initiative!.id,
        checkpointId: checkpoint!.id,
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

  async function createCheck(
    world: World,
    values: Partial<typeof readinessChecks.$inferInsert> = {},
  ) {
    const [row] = await inContext(world, (tx) =>
      tx
        .insert(readinessChecks)
        .values({
          organizationId: world.organizationId,
          checkpointId: world.checkpointId,
          title: 'Forms signed',
          ...values,
        })
        .returning(),
    );

    return row!;
  }

  async function createDecision(
    world: World,
    values: Partial<typeof decisionRecords.$inferInsert> = {},
  ) {
    const [row] = await inContext(world, (tx) =>
      tx
        .insert(decisionRecords)
        .values({
          organizationId: world.organizationId,
          initiativeId: world.initiativeId,
          title: 'Which carrier?',
          ...values,
        })
        .returning(),
    );

    return row!;
  }

  describe('what the tables store', () => {
    it('starts a check as pending and a decision as open, with no owner or date', async () => {
      const world = await createWorld('defaults');

      await expect(createCheck(world)).resolves.toMatchObject({
        outcome: 'pending',
        ownerMembershipId: null,
      });
      await expect(createDecision(world)).resolves.toMatchObject({
        state: 'open',
        ownerMembershipId: null,
        dueDate: null,
      });
    });

    it('accepts every outcome and state, an owner, and a due date', async () => {
      const world = await createWorld('values');
      const ownerMembershipId = world.membershipId;

      for (const outcome of readinessOutcomes) {
        await expect(
          createCheck(world, { outcome, ownerMembershipId }),
        ).resolves.toMatchObject({ outcome, ownerMembershipId });
      }

      for (const state of decisionStates) {
        await expect(
          createDecision(world, {
            state,
            ownerMembershipId,
            dueDate: '2027-02-15',
          }),
        ).resolves.toMatchObject({
          state,
          ownerMembershipId,
          dueDate: '2027-02-15',
        });
      }
    });

    it('refuses a blank or over-long title and an unknown outcome or state', async () => {
      const world = await createWorld('checks');

      for (const title of ['', '   ', 'x'.repeat(121)]) {
        await expect(sqlState(createCheck(world, { title }))).resolves.toBe(
          CHECK_VIOLATION,
        );
        await expect(sqlState(createDecision(world, { title }))).resolves.toBe(
          CHECK_VIOLATION,
        );
      }

      await expect(
        sqlState(
          createCheck(world, { outcome: 'waived' as unknown as 'passed' }),
        ),
      ).resolves.toBe(CHECK_VIOLATION);
      await expect(
        sqlState(
          createDecision(world, { state: 'maybe' as unknown as 'open' }),
        ),
      ).resolves.toBe(CHECK_VIOLATION);
      await expect(
        createCheck(world, { title: 'x'.repeat(120) }),
      ).resolves.toMatchObject({ outcome: 'pending' });
      await expect(
        createDecision(world, { title: 'x'.repeat(120) }),
      ).resolves.toMatchObject({ state: 'open' });
    });
  });

  describe('references', () => {
    it('cannot cross organizations, on insert or on update', async () => {
      const mine = await createWorld('ref-a');
      const theirs = await createWorld('ref-b');
      const check = await createCheck(mine);
      const decision = await createDecision(mine);
      const foreignOwner = { ownerMembershipId: theirs.membershipId };

      for (const attempt of [
        () => createCheck(mine, { checkpointId: theirs.checkpointId }),
        () => createCheck(mine, foreignOwner),
        () => createDecision(mine, { initiativeId: theirs.initiativeId }),
        () => createDecision(mine, foreignOwner),
      ]) {
        await expect(sqlState(attempt())).resolves.toBe(FOREIGN_KEY_VIOLATION);
      }

      for (const values of [
        { checkpointId: theirs.checkpointId },
        foreignOwner,
      ]) {
        await expect(
          sqlState(
            inContext(mine, (tx) =>
              tx
                .update(readinessChecks)
                .set(values)
                .where(eq(readinessChecks.id, check.id)),
            ),
          ),
        ).resolves.toBe(FOREIGN_KEY_VIOLATION);
      }

      for (const values of [
        { initiativeId: theirs.initiativeId },
        foreignOwner,
      ]) {
        await expect(
          sqlState(
            inContext(mine, (tx) =>
              tx
                .update(decisionRecords)
                .set(values)
                .where(eq(decisionRecords.id, decision.id)),
            ),
          ),
        ).resolves.toBe(FOREIGN_KEY_VIOLATION);
      }
    });

    it('cannot cross organizations even for a role that bypasses row-level security', async () => {
      const mine = await createWorld('super-a');
      const theirs = await createWorld('super-b');

      await expect(
        sqlState(
          owner.pool.query(
            `insert into readiness_checks (organization_id, checkpoint_id, title)
             values ($1, $2, 'Planted')`,
            [mine.organizationId, theirs.checkpointId],
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
      await expect(
        sqlState(
          owner.pool.query(
            `insert into decision_records (organization_id, initiative_id, title)
             values ($1, $2, 'Planted')`,
            [mine.organizationId, theirs.initiativeId],
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it('keeps a checkpoint, an initiative, and an owner while records hang on them', async () => {
      const world = await createWorld('delete');
      // An initiative with nothing but a decision, so only its foreign key
      // can refuse the delete.
      const [lone] = await inContext(world, (tx) =>
        tx
          .insert(initiatives)
          .values({ organizationId: world.organizationId, name: 'Lone' })
          .returning(),
      );
      await createCheck(world);
      await createDecision(world, { initiativeId: lone!.id });

      const deleteCheckpoint = () =>
        inContext(world, (tx) =>
          tx.delete(checkpoints).where(eq(checkpoints.id, world.checkpointId)),
        );
      const deleteInitiative = () =>
        inContext(world, (tx) =>
          tx.delete(initiatives).where(eq(initiatives.id, lone!.id)),
        );

      expect(DELETE_REFUSED).toContain(await sqlState(deleteCheckpoint()));
      expect(DELETE_REFUSED).toContain(await sqlState(deleteInitiative()));

      await inContext(world, async (tx) => {
        await tx.delete(readinessChecks);
        await tx.delete(decisionRecords);
      });
      await deleteCheckpoint();
      await deleteInitiative();

      const other = await createWorld('delete-owner');
      await createCheck(other, { ownerMembershipId: other.membershipId });
      const remove = () =>
        owner.pool.query('delete from memberships where id = $1', [
          other.membershipId,
        ]);

      // The runtime role never deletes memberships, so this is the owner role.
      expect(DELETE_REFUSED).toContain(await sqlState(remove()));
      await inContext(other, (tx) => tx.delete(readinessChecks));
      await createDecision(other, { ownerMembershipId: other.membershipId });
      expect(DELETE_REFUSED).toContain(await sqlState(remove()));
    });
  });

  describe('row-level security', () => {
    async function rowsOf(world: World) {
      return inContext(world, async (tx) => ({
        checks: await tx.select().from(readinessChecks),
        decisions: await tx.select().from(decisionRecords),
      }));
    }

    it('shows each organization only its own rows', async () => {
      const mine = await createWorld('rls-a');
      const theirs = await createWorld('rls-b');
      const check = await createCheck(mine);
      const decision = await createDecision(mine);
      await createCheck(theirs);
      await createDecision(theirs);

      const seen = await rowsOf(mine);

      expect(seen.checks.map((row) => row.id)).toEqual([check.id]);
      expect(seen.decisions.map((row) => row.id)).toEqual([decision.id]);
    });

    it("cannot update or delete another organization's rows", async () => {
      const mine = await createWorld('write-a');
      const theirs = await createWorld('write-b');
      await createCheck(theirs, { title: 'Theirs' });
      await createDecision(theirs, { title: 'Theirs' });

      // No WHERE or RETURNING, so PostgreSQL does not apply the SELECT policy
      // and only the update and delete policies protect the rows.
      await inContext(mine, async (tx) => {
        await tx.update(readinessChecks).set({ title: 'Taken over' });
        await tx.update(decisionRecords).set({ title: 'Taken over' });
      });
      const afterUpdate = await rowsOf(theirs);
      await inContext(mine, async (tx) => {
        await tx.delete(readinessChecks);
        await tx.delete(decisionRecords);
      });
      const afterDelete = await rowsOf(theirs);

      expect(afterUpdate.checks.map((row) => row.title)).toEqual(['Theirs']);
      expect(afterUpdate.decisions.map((row) => row.title)).toEqual(['Theirs']);
      expect(afterDelete.checks).toHaveLength(1);
      expect(afterDelete.decisions).toHaveLength(1);
    });

    it('refuses a row for another organization, and moving one there', async () => {
      const mine = await createWorld('move-a');
      const theirs = await createWorld('move-b');
      await createCheck(mine);
      await createDecision(mine);

      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(readinessChecks).values({
              organizationId: theirs.organizationId,
              checkpointId: theirs.checkpointId,
              title: 'Planted',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(decisionRecords).values({
              organizationId: theirs.organizationId,
              initiativeId: theirs.initiativeId,
              title: 'Planted',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      // Without a WHERE, so only the update policy's WITH CHECK can refuse.
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.update(readinessChecks).set({
              organizationId: theirs.organizationId,
              checkpointId: theirs.checkpointId,
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.update(decisionRecords).set({
              organizationId: theirs.organizationId,
              initiativeId: theirs.initiativeId,
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });

    it('fails closed without an organization context', async () => {
      const world = await createWorld('none');
      await createCheck(world);
      await createDecision(world);
      const outside = <T>(work: Parameters<typeof withContext<T>>[2]) =>
        withContext(db, { userId: world.userId }, work);

      await expect(
        outside(async (tx) => [
          ...(await tx.select().from(readinessChecks)),
          ...(await tx.select().from(decisionRecords)),
        ]),
      ).resolves.toEqual([]);
      await expect(
        sqlState(
          outside((tx) =>
            tx.insert(readinessChecks).values({
              organizationId: world.organizationId,
              checkpointId: world.checkpointId,
              title: 'Nowhere',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          outside((tx) =>
            tx.insert(decisionRecords).values({
              organizationId: world.organizationId,
              initiativeId: world.initiativeId,
              title: 'Nowhere',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });
  });

  describe('the tables themselves', () => {
    const tables = ['decision_records', 'readiness_checks'];

    it('gives the runtime role read and write, but not truncate', async () => {
      for (const table of tables) {
        const result = await owner.pool.query(
          `select
             has_table_privilege('relaygrid_app', $1, 'SELECT') as select,
             has_table_privilege('relaygrid_app', $1, 'INSERT') as insert,
             has_table_privilege('relaygrid_app', $1, 'UPDATE') as update,
             has_table_privilege('relaygrid_app', $1, 'DELETE') as delete,
             has_table_privilege('relaygrid_app', $1, 'TRUNCATE') as truncate`,
          [table],
        );

        expect(result.rows[0]).toEqual({
          select: true,
          insert: true,
          update: true,
          delete: true,
          truncate: false,
        });
      }
    });

    it('applies row-level security to both, even for their owner', async () => {
      const result = await owner.pool.query(
        `select relname, relrowsecurity, relforcerowsecurity
           from pg_class where relname = any($1) order by relname`,
        [tables],
      );

      expect(result.rows).toEqual(
        tables.map((relname) => ({
          relname,
          relrowsecurity: true,
          relforcerowsecurity: true,
        })),
      );
    });

    it('restricts deletes through every foreign key, within one organization', async () => {
      const result = await owner.pool.query(
        `select conname, pg_get_constraintdef(oid) as definition
           from pg_constraint
          where contype = 'f' and conrelid = any($1::regclass[])
          order by conname`,
        [tables],
      );
      const restrict = (columns: string, target: string) =>
        `FOREIGN KEY (${columns}) REFERENCES ${target} ON DELETE RESTRICT`;
      const toOrganization = restrict('organization_id', 'organizations(id)');
      const toOwner = restrict(
        'organization_id, owner_membership_id',
        'memberships(organization_id, id)',
      );

      expect(
        Object.fromEntries(
          result.rows.map((row) => [row.conname, row.definition]),
        ),
      ).toEqual({
        decision_records_initiative_fk: restrict(
          'organization_id, initiative_id',
          'initiatives(organization_id, id)',
        ),
        decision_records_organization_id_organizations_id_fk: toOrganization,
        decision_records_owner_membership_fk: toOwner,
        readiness_checks_checkpoint_fk: restrict(
          'organization_id, checkpoint_id',
          'checkpoints(organization_id, id)',
        ),
        readiness_checks_organization_id_organizations_id_fk: toOrganization,
        readiness_checks_owner_membership_fk: toOwner,
      });
    });

    it('indexes each table by organization and parent', async () => {
      const result = await owner.pool.query(
        `select indexname, indexdef from pg_indexes
          where indexname in ('decision_records_initiative_idx',
                              'readiness_checks_checkpoint_idx')
          order by indexname`,
      );

      expect(
        result.rows.map((row) => row.indexdef.split(' USING ')[1]),
      ).toEqual([
        'btree (organization_id, initiative_id)',
        'btree (organization_id, checkpoint_id)',
      ]);
    });
  });
});
