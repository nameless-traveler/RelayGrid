import { randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database, DatabaseConnection } from './client.js';
import { withContext } from './context.js';
import { withOutbox } from './outbox.js';
import { memberships, organizations, outboxEvents, users } from './schema.js';
import { createTestDatabase, sqlState, type TestDatabase } from './testing.js';

const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
// PostgreSQL's jsonb cannot store a NUL character.
const UNTRANSLATABLE_CHARACTER = '22P05';

describe('transactional outbox (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let db: Database;

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_outbox_it' });
    owner = database.owner;
    db = database.runtime.db;
  });

  afterAll(async () => {
    await database?.drop();
  });

  async function createUser(label: string): Promise<string> {
    const [user] = await db
      .insert(users)
      .values({ email: `${label}@example.com`, name: label })
      .returning();

    return user!.id;
  }

  /** The domain change used by these tests: a new organization with an owner. */
  async function createOrganization(
    userId: string,
    id: string,
    slug: string,
    tx: Parameters<Parameters<typeof withContext>[2]>[0],
  ) {
    await tx.insert(organizations).values({ id, name: slug, slug });
    await tx
      .insert(memberships)
      .values({ organizationId: id, userId, role: 'owner' });
  }

  async function eventsOf(organizationId: string) {
    return withContext(db, { organizationId }, (tx) =>
      tx.select().from(outboxEvents).orderBy(outboxEvents.id),
    );
  }

  async function organizationCount(id: string): Promise<number> {
    const result = await owner.pool.query(
      'select count(*)::int as count from organizations where id = $1',
      [id],
    );

    return result.rows[0].count;
  }

  describe('atomic persistence', () => {
    it('commits the change and its events together, in order', async () => {
      const userId = await createUser('writer');
      const id = randomUUID();

      await withOutbox(
        db,
        { userId, organizationId: id },
        async (tx, events) => {
          await createOrganization(userId, id, 'atomic-ok', tx);
          events.record({
            type: 'organization.created',
            payload: { slug: 'atomic-ok' },
          });
          events.record({
            type: 'membership.added',
            payload: { role: 'owner' },
          });
        },
      );

      expect(await organizationCount(id)).toBe(1);

      const events = await eventsOf(id);

      expect(events.map((event) => event.type)).toEqual([
        'organization.created',
        'membership.added',
      ]);
      expect(events[0]!.id).toBeLessThan(events[1]!.id);
      expect(events[0]).toMatchObject({
        organizationId: id,
        actorUserId: userId,
        payload: { slug: 'atomic-ok' },
        deliveredAt: null,
      });
    });

    it('returns what the callback returns', async () => {
      const userId = await createUser('returner');
      const id = randomUUID();

      const result = await withOutbox(
        db,
        { userId, organizationId: id },
        async (tx, events) => {
          await createOrganization(userId, id, 'returns-value', tx);
          events.record({ type: 'organization.created' });

          return { created: id };
        },
      );

      expect(result).toEqual({ created: id });
      expect((await eventsOf(id))[0]!.payload).toEqual({});
    });

    it('stores nothing extra when no event was recorded', async () => {
      const userId = await createUser('quiet');
      const id = randomUUID();

      await withOutbox(db, { userId, organizationId: id }, (tx) =>
        createOrganization(userId, id, 'no-events', tx),
      );

      expect(await organizationCount(id)).toBe(1);
      expect(await eventsOf(id)).toEqual([]);
    });

    it('rolls back the change and the events if the callback throws', async () => {
      const userId = await createUser('thrower');
      const id = randomUUID();

      await expect(
        withOutbox(db, { userId, organizationId: id }, async (tx, events) => {
          await createOrganization(userId, id, 'rolled-back', tx);
          events.record({ type: 'organization.created' });

          throw new Error('the use case failed');
        }),
      ).rejects.toThrow('the use case failed');

      expect(await organizationCount(id)).toBe(0);
      expect(await eventsOf(id)).toEqual([]);
    });

    it('rolls back the change if an event cannot be stored', async () => {
      const userId = await createUser('unstorable');
      const id = randomUUID();

      // PostgreSQL's jsonb cannot hold a NUL character, so this insert fails
      // after the organization was already written in the same transaction.
      await expect(
        sqlState(
          withOutbox(db, { userId, organizationId: id }, async (tx, events) => {
            await createOrganization(userId, id, 'event-fails', tx);
            events.record({
              type: 'organization.created',
              payload: { note: '\u0000' },
            });
          }),
        ),
      ).resolves.toBe(UNTRANSLATABLE_CHARACTER);

      expect(await organizationCount(id)).toBe(0);
      expect(await eventsOf(id)).toEqual([]);
    });

    it.each([
      ['no dot', 'created'],
      ['an uppercase letter', 'Initiative.created'],
      ['a leading digit', '1st.created'],
      ['a space', 'initiative created'],
      ['an empty segment', 'initiative.'],
    ])(
      'rejects an event type with %s before writing anything',
      async (_, type) => {
        const userId = await createUser(`badtype-${randomUUID().slice(0, 8)}`);
        const id = randomUUID();

        await expect(
          withOutbox(db, { userId, organizationId: id }, async (tx, events) => {
            await createOrganization(
              userId,
              id,
              `bad-${randomUUID().slice(0, 8)}`,
              tx,
            );
            events.record({ type });
          }),
        ).rejects.toThrow(/Invalid event type/);

        expect(await organizationCount(id)).toBe(0);
      },
    );

    it('refuses an event recorded after the callback finished', async () => {
      const userId = await createUser('late');
      const id = randomUUID();
      let keep: { record(event: { type: string }): void } | undefined;

      await withOutbox(
        db,
        { userId, organizationId: id },
        async (tx, events) => {
          await createOrganization(userId, id, 'late-event', tx);
          keep = events;
        },
      );

      expect(() => keep!.record({ type: 'organization.created' })).toThrow(
        /after its transaction callback finished/,
      );
      expect(await eventsOf(id)).toEqual([]);
    });
  });

  describe('tenant isolation', () => {
    it("shows an organization's events only in its own context", async () => {
      const userA = await createUser('tenant-a');
      const userB = await createUser('tenant-b');
      const a = randomUUID();
      const b = randomUUID();

      for (const [userId, id, slug] of [
        [userA, a, 'iso-a'],
        [userB, b, 'iso-b'],
      ] as const) {
        await withOutbox(
          db,
          { userId, organizationId: id },
          async (tx, events) => {
            await createOrganization(userId, id, slug, tx);
            events.record({ type: 'organization.created', payload: { slug } });
          },
        );
      }

      expect((await eventsOf(a)).map((e) => e.payload)).toEqual([
        { slug: 'iso-a' },
      ]);
      expect((await eventsOf(b)).map((e) => e.payload)).toEqual([
        { slug: 'iso-b' },
      ]);

      // With no organization context, or a user context only, nothing is visible.
      const none = await withContext(db, {}, (tx) =>
        tx.select().from(outboxEvents),
      );
      const userOnly = await withContext(db, { userId: userA }, (tx) =>
        tx.select().from(outboxEvents),
      );

      expect(none).toEqual([]);
      expect(userOnly).toEqual([]);
    });

    it('cannot write an event into another organization', async () => {
      const userId = await createUser('writer-x');
      const mine = randomUUID();
      const theirs = randomUUID();

      for (const [id, slug] of [
        [mine, 'x-mine'],
        [theirs, 'x-theirs'],
      ] as const) {
        await withOutbox(db, { userId, organizationId: id }, (tx) =>
          createOrganization(userId, id, slug, tx),
        );
      }

      await expect(
        sqlState(
          withContext(db, { userId, organizationId: mine }, (tx) =>
            tx.insert(outboxEvents).values({
              organizationId: theirs,
              actorUserId: userId,
              type: 'organization.created',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });

    it('cannot record an event as another user', async () => {
      const me = await createUser('me');
      const someoneElse = await createUser('someone-else');
      const id = randomUUID();

      await withOutbox(db, { userId: me, organizationId: id }, (tx) =>
        createOrganization(me, id, 'forged-actor', tx),
      );

      await expect(
        sqlState(
          withContext(db, { userId: me, organizationId: id }, (tx) =>
            tx.insert(outboxEvents).values({
              organizationId: id,
              actorUserId: someoneElse,
              type: 'organization.created',
            }),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });
  });

  describe('append-only for the runtime role', () => {
    async function oneEvent() {
      const userId = await createUser(`append-${randomUUID().slice(0, 8)}`);
      const id = randomUUID();

      await withOutbox(
        db,
        { userId, organizationId: id },
        async (tx, events) => {
          await createOrganization(userId, id, `append-${id.slice(0, 8)}`, tx);
          events.record({ type: 'organization.created' });
        },
      );

      return { userId, id };
    }

    it('cannot mark an event delivered', async () => {
      const { userId, id } = await oneEvent();

      await expect(
        sqlState(
          withContext(db, { userId, organizationId: id }, (tx) =>
            tx
              .update(outboxEvents)
              .set({ deliveredAt: new Date() })
              .where(eq(outboxEvents.organizationId, id)),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
    });

    it('cannot delete an event', async () => {
      const { userId, id } = await oneEvent();

      await expect(
        sqlState(
          withContext(db, { userId, organizationId: id }, (tx) =>
            tx.delete(outboxEvents).where(eq(outboxEvents.organizationId, id)),
          ),
        ),
      ).resolves.toBe(INSUFFICIENT_PRIVILEGE);
      expect(await eventsOf(id)).toHaveLength(1);
    });
  });

  describe('database checks (as the owner, bypassing the helper)', () => {
    async function insertRaw(type: string, payload: string) {
      const userId = await createUser(`raw-${randomUUID().slice(0, 8)}`);
      const id = randomUUID();

      await withOutbox(db, { userId, organizationId: id }, (tx) =>
        createOrganization(userId, id, `raw-${id.slice(0, 8)}`, tx),
      );

      return owner.db.execute(
        sql`insert into outbox_events (organization_id, type, payload) values (${id}, ${type}, ${payload}::jsonb)`,
      );
    }

    it.each(['created', 'Initiative.created', 'a..b', 'a.b '])(
      'refuses the event type "%s"',
      async (type) => {
        await expect(sqlState(insertRaw(type, '{}'))).resolves.toBe(
          CHECK_VIOLATION,
        );
      },
    );

    it.each(['[]', '"text"', '1', 'null'])(
      'refuses the payload %s, which is not an object',
      async (payload) => {
        await expect(
          sqlState(insertRaw('organization.created', payload)),
        ).resolves.toBe(CHECK_VIOLATION);
      },
    );

    it('accepts a well-formed event', async () => {
      await expect(
        insertRaw('organization.created', '{"a":1}'),
      ).resolves.toBeDefined();
    });
  });
});
