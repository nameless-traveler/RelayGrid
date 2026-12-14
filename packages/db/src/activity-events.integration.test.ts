import { randomUUID } from 'node:crypto';

import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database, DatabaseConnection } from './client.js';
import { withContext } from './context.js';
import {
  activityEvents,
  initiatives,
  memberships,
  organizations,
  users,
} from './schema.js';
import { createTestDatabase, sqlState, type TestDatabase } from './testing.js';

const INSUFFICIENT_PRIVILEGE = '42501';
const FOREIGN_KEY_VIOLATION = '23503';
const CHECK_VIOLATION = '23514';
const NOT_NULL_VIOLATION = '23502';

interface World {
  readonly userId: string;
  readonly organizationId: string;
  readonly membershipId: string;
}

describe('activity events (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let db: Database;

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_activity_it' });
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

  describe('activity events', () => {
    async function record(world: World, values: object = {}) {
      const [event] = await inContext(world, (tx) =>
        tx
          .insert(activityEvents)
          .values({
            organizationId: world.organizationId,
            actorMembershipId: world.membershipId,
            subjectType: 'initiative',
            subjectId: randomUUID(),
            type: 'initiative.created',
            payload: { name: 'Launch' },
            ...values,
          })
          .returning(),
      );

      return event!;
    }

    it('records an event with its actor and reads it back, newest first', async () => {
      const world = await createWorld('events-ok');
      const first = await record(world, { type: 'initiative.created' });
      const second = await record(world, { type: 'initiative.updated' });

      const events = await inContext(world, (tx) =>
        tx
          .select()
          .from(activityEvents)
          .orderBy(desc(activityEvents.createdAt), desc(activityEvents.id)),
      );

      expect(events.map((event) => event.id)).toEqual([second.id, first.id]);
      expect(first).toMatchObject({
        actorMembershipId: world.membershipId,
        payload: { name: 'Launch' },
      });
    });

    it('chooses the id and the time itself', async () => {
      const world = await createWorld('events-stamp');
      const chosenId = randomUUID();

      const event = await record(world, {
        id: chosenId,
        createdAt: new Date('2999-01-01T00:00:00Z'),
      });

      expect(event.id).not.toBe(chosenId);
      expect(Math.abs(event.createdAt.getTime() - Date.now())).toBeLessThan(
        60_000,
      );
    });

    it('requires an actor', async () => {
      const world = await createWorld('events-no-actor');

      // The policy refuses it for the runtime role; the column refuses it for
      // a role that bypasses row-level security.
      await expect(
        sqlState(record(world, { actorMembershipId: null })),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          owner.pool.query(
            `insert into activity_events
               (organization_id, actor_membership_id, subject_type, subject_id, type)
             values ($1, null, 'initiative', $2, 'initiative.created')`,
            [world.organizationId, randomUUID()],
          ),
        ),
      ).resolves.toBe(NOT_NULL_VIOLATION);
    });

    it('fails closed without an organization context', async () => {
      const world = await createWorld('events-none');
      await record(world);

      const events = await withContext(db, { userId: world.userId }, (tx) =>
        tx.select().from(activityEvents),
      );

      expect(events).toEqual([]);
      await expect(
        sqlState(
          withContext(db, { userId: world.userId }, (tx) =>
            tx.insert(activityEvents).values({
              organizationId: world.organizationId,
              actorMembershipId: world.membershipId,
              subjectType: 'initiative',
              subjectId: randomUUID(),
              type: 'initiative.created',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });

    it("refuses a membership of another organization as the actor, even the caller's own", async () => {
      const mine = await createWorld('events-both-a');
      const theirs = await createWorld('events-both-b');
      const [ownInTheirs] = await inContext(theirs, (tx) =>
        tx
          .insert(memberships)
          .values({
            organizationId: theirs.organizationId,
            userId: mine.userId,
            role: 'operator',
          })
          .returning(),
      );

      await expect(
        sqlState(record(mine, { actorMembershipId: ownInTheirs!.id })),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });

    it('keeps an event after the record it describes is deleted', async () => {
      const world = await createWorld('events-outlive');
      const [initiative] = await inContext(world, (tx) =>
        tx
          .insert(initiatives)
          .values({ organizationId: world.organizationId, name: 'Launch' })
          .returning(),
      );
      const event = await record(world, { subjectId: initiative!.id });

      await inContext(world, (tx) =>
        tx.delete(initiatives).where(eq(initiatives.id, initiative!.id)),
      );
      const remaining = await inContext(world, (tx) =>
        tx.select().from(activityEvents).where(eq(activityEvents.id, event.id)),
      );

      expect(remaining).toHaveLength(1);
    });

    it('is append-only for the runtime role', async () => {
      const world = await createWorld('events-append');
      const event = await record(world);

      await expect(
        sqlState(
          inContext(world, (tx) =>
            tx
              .update(activityEvents)
              .set({ type: 'initiative.rewritten' })
              .where(eq(activityEvents.id, event.id)),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      await expect(
        sqlState(
          inContext(world, (tx) =>
            tx.delete(activityEvents).where(eq(activityEvents.id, event.id)),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });

    it("hides another organization's events and refuses to write into it", async () => {
      const mine = await createWorld('events-a');
      const theirs = await createWorld('events-b');
      await record(theirs);

      expect(
        await inContext(mine, (tx) => tx.select().from(activityEvents)),
      ).toEqual([]);
      // The caller is also a member of the other organization, so the actor
      // passes its checks and only the organization clause can refuse. There is
      // no RETURNING, so the SELECT policy does not also refuse the new row.
      const [ownInTheirs] = await inContext(theirs, (tx) =>
        tx
          .insert(memberships)
          .values({
            organizationId: theirs.organizationId,
            userId: mine.userId,
            role: 'operator',
          })
          .returning(),
      );
      await expect(
        sqlState(
          inContext(mine, (tx) =>
            tx.insert(activityEvents).values({
              organizationId: theirs.organizationId,
              actorMembershipId: ownInTheirs!.id,
              subjectType: 'initiative',
              subjectId: randomUUID(),
              type: 'initiative.created',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      expect(
        await inContext(theirs, (tx) => tx.select().from(activityEvents)),
      ).toHaveLength(1);
    });

    it('refuses to record an action as someone else, or as a removed member', async () => {
      const world = await createWorld('events-actor');
      const [colleagueUser] = await db
        .insert(users)
        .values({ email: 'events-colleague@example.com', name: 'Colleague' })
        .returning();
      const [colleague] = await inContext(world, (tx) =>
        tx
          .insert(memberships)
          .values({
            organizationId: world.organizationId,
            userId: colleagueUser!.id,
            role: 'operator',
          })
          .returning(),
      );

      // The owner acting, but naming the colleague as the actor.
      await expect(
        sqlState(record(world, { actorMembershipId: colleague!.id })),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);

      // The colleague acting as themselves works until they are removed.
      const asColleague: World = {
        ...world,
        userId: colleagueUser!.id,
        membershipId: colleague!.id,
      };
      await record(asColleague);
      await inContext(world, (tx) =>
        tx
          .update(memberships)
          .set({ removedAt: new Date() })
          .where(eq(memberships.id, colleague!.id)),
      );
      await expect(sqlState(record(asColleague))).resolves.toBe(
        INSUFFICIENT_PRIVILEGE,
      );
    });

    it.each([
      ['a type without a dot', { type: 'created' }],
      ['a type in capitals', { type: 'Initiative.created' }],
      ['a subject type in capitals', { subjectType: 'Initiative' }],
      ['a type longer than 100 characters', { type: `a.${'b'.repeat(99)}` }],
      [
        'a subject type longer than 50 characters',
        { subjectType: 'a'.repeat(51) },
      ],
      ['a payload over 16 KiB', { payload: { text: 'x'.repeat(16_400) } }],
      ['a payload that is not an object', { payload: [] as never }],
    ])('refuses %s', async (_label, values) => {
      const world = await createWorld(`events-bad-${randomUUID().slice(0, 8)}`);

      await expect(sqlState(record(world, values))).resolves.toBe(
        CHECK_VIOLATION,
      );
    });
  });

  describe('references and privileges', () => {
    it('refuses an actor from another organization even for a role that bypasses row-level security', async () => {
      const mine = await createWorld('actor-fk-a');
      const theirs = await createWorld('actor-fk-b');

      await expect(
        sqlState(
          owner.pool.query(
            `insert into activity_events
               (organization_id, actor_membership_id, subject_type, subject_id, type)
             values ($1, $2, 'initiative', $3, 'initiative.created')`,
            [mine.organizationId, theirs.membershipId, randomUUID()],
          ),
        ),
      ).resolves.toBe(FOREIGN_KEY_VIOLATION);
    });

    it('lets the runtime role append and read events but not rewrite them', async () => {
      const result = await owner.pool.query(
        `select
           has_table_privilege('relaygrid_app', 'activity_events', 'INSERT') as events_insert,
           has_table_privilege('relaygrid_app', 'activity_events', 'SELECT') as events_select,
           has_table_privilege('relaygrid_app', 'activity_events', 'UPDATE') as events_update,
           has_table_privilege('relaygrid_app', 'activity_events', 'DELETE') as events_delete,
           has_table_privilege('relaygrid_app', 'activity_events', 'TRUNCATE') as events_truncate`,
      );

      expect(result.rows[0]).toEqual({
        events_insert: true,
        events_select: true,
        events_update: false,
        events_delete: false,
        events_truncate: false,
      });
    });

    it('applies row-level security to the table, even for its owner', async () => {
      const result = await owner.pool.query(
        `select relrowsecurity, relforcerowsecurity
           from pg_class where relname = 'activity_events'`,
      );

      expect(result.rows).toEqual([
        { relrowsecurity: true, relforcerowsecurity: true },
      ]);
    });
  });
});
