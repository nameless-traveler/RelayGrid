import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { withContext } from './context.js';
import {
  createOutboxRelay,
  type OutboxRelay,
  type PendingEvent,
} from './outbox-relay.js';
import { createOrganizationRepository } from './repositories/organizations.js';
import {
  memberships,
  notificationDeliveries,
  notificationPreferences,
  users,
} from './schema.js';
import { createTestDatabase, type TestDatabase } from './testing.js';

describe('the relay role and notification rows', () => {
  let database: TestDatabase;
  let relay: OutboxRelay;
  const ids = {} as Record<
    'ada' | 'cal' | 'bob' | 'acme' | 'bolt' | 'adaIn' | 'calIn',
    string
  >;

  const asOwner = (text: string, params: unknown[] = []) =>
    database.owner.pool.query(text, params);
  const asRelay = (text: string) => database.relay.pool.query(text);

  async function event(type = 'checkpoint.updated'): Promise<number> {
    const { rows } = await asOwner(
      'insert into outbox_events (organization_id, type, payload) values ($1, $2, $3) returning id',
      [ids.acme, type, {}],
    );

    return Number((rows[0] as { id: string }).id);
  }

  const delivery = (organizationId: string, membershipId: string) => ({
    organizationId,
    membershipId,
    outboxEventId: 1,
    channel: 'in_app' as const,
    eventType: 'checkpoint.updated',
    reason: 'assigned' as const,
    subjectType: 'checkpoint' as const,
    subjectId: ids.acme,
  });

  /** The rows a member (or, with no user, the worker) can read. */
  const read = (organizationId: string, userId?: string) =>
    withContext(
      database.runtime.db,
      { organizationId, ...(userId ? { userId } : {}) },
      (tx) =>
        tx
          .select({ membershipId: notificationDeliveries.membershipId })
          .from(notificationDeliveries),
    );

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_outbox_it' });
    relay = createOutboxRelay(database.relay.db);
    const { db } = database.runtime;

    for (const name of ['ada', 'cal', 'bob'] as const) {
      const [user] = await db
        .insert(users)
        .values({ email: `${name}@example.com`, name })
        .returning();
      ids[name] = user!.id;
    }

    const organizations = createOrganizationRepository(db);
    const acme = await organizations.create(ids.ada, {
      name: 'Acme',
      slug: 'acme',
    });
    const bolt = await organizations.create(ids.bob, {
      name: 'Bolt',
      slug: 'bolt',
    });
    ids.acme = acme.ok ? acme.organization.id : '';
    ids.bolt = bolt.ok ? bolt.organization.id : '';
    await withContext(db, { organizationId: ids.acme }, (tx) =>
      tx.insert(memberships).values({
        organizationId: ids.acme,
        userId: ids.cal,
        role: 'contributor',
      }),
    );
    const { rows } = await asOwner(
      'select id, user_id from memberships where organization_id = $1',
      [ids.acme],
    );
    for (const row of rows as { id: string; user_id: string }[]) {
      ids[row.user_id === ids.ada ? 'adaIn' : 'calIn'] = row.id;
    }
  });

  afterAll(async () => {
    await database?.drop();
  });

  beforeEach(async () => {
    await asOwner('delete from notification_deliveries');
    await asOwner('delete from outbox_events');
  });

  describe('notification rows', () => {
    const write = (
      context: { organizationId: string; userId?: string },
      values: ReturnType<typeof delivery>,
    ) =>
      withContext(database.runtime.db, context, (tx) =>
        tx.insert(notificationDeliveries).values(values),
      );

    it('are read by the member they are for, and by nobody else', async () => {
      await write({ organizationId: ids.acme }, delivery(ids.acme, ids.calIn));

      expect(await read(ids.acme, ids.cal)).toHaveLength(1);
      // An owner of the organization does not read a member's notifications.
      expect(await read(ids.acme, ids.ada)).toEqual([]);
      // The worker reads them, to email one; it names no user.
      expect(await read(ids.acme)).toHaveLength(1);
      expect(await read(ids.bolt)).toEqual([]);
      expect(await read(ids.bolt, ids.bob)).toEqual([]);
      expect(await read(ids.bolt, ids.cal)).toEqual([]);
    });

    it('cannot be written by a request, or across organizations', async () => {
      await expect(
        write(
          { organizationId: ids.acme, userId: ids.cal },
          delivery(ids.acme, ids.calIn),
        ),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
      await expect(
        write({ organizationId: ids.bolt }, delivery(ids.acme, ids.calIn)),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
      // A Bolt row cannot name an Acme member either.
      await expect(
        write({ organizationId: ids.bolt }, delivery(ids.bolt, ids.calIn)),
      ).rejects.toMatchObject({ cause: { code: '23503' } });
    });

    it('are marked read by their member only', async () => {
      await write({ organizationId: ids.acme }, delivery(ids.acme, ids.calIn));
      const markAll = (organizationId: string, userId?: string) =>
        withContext(
          database.runtime.db,
          { organizationId, ...(userId ? { userId } : {}) },
          async (tx) =>
            (
              await tx
                .update(notificationDeliveries)
                .set({ readAt: new Date() })
            ).rowCount,
        );

      expect(await markAll(ids.acme, ids.ada)).toBe(0);
      expect(await markAll(ids.acme)).toBe(0);
      expect(await markAll(ids.bolt, ids.cal)).toBe(0);
      expect(await markAll(ids.acme, ids.cal)).toBe(1);
    });

    it('follow choices only their member can read or change', async () => {
      const as = (organizationId: string, userId?: string) => ({
        organizationId,
        ...(userId ? { userId } : {}),
      });
      const choose = (context: ReturnType<typeof as>) =>
        withContext(database.runtime.db, context, (tx) =>
          tx.insert(notificationPreferences).values({
            organizationId: ids.acme,
            membershipId: ids.calIn,
            owner: false,
          }),
        );
      const readChoices = (context: ReturnType<typeof as>) =>
        withContext(database.runtime.db, context, (tx) =>
          tx.select().from(notificationPreferences),
        );
      const turnOn = (context: ReturnType<typeof as>) =>
        withContext(
          database.runtime.db,
          context,
          async (tx) =>
            (await tx.update(notificationPreferences).set({ owner: true }))
              .rowCount,
        );

      for (const context of [
        as(ids.acme, ids.ada),
        as(ids.acme),
        as(ids.bolt, ids.cal),
      ]) {
        await expect(choose(context)).rejects.toMatchObject({
          cause: { code: '42501' },
        });
      }
      await choose(as(ids.acme, ids.cal));

      expect(await readChoices(as(ids.acme, ids.cal))).toHaveLength(1);
      // The worker has to read them; an owner of the organization does not.
      expect(await readChoices(as(ids.acme))).toHaveLength(1);
      expect(await readChoices(as(ids.acme, ids.ada))).toEqual([]);
      expect(await readChoices(as(ids.bolt, ids.bob))).toEqual([]);
      expect(await readChoices(as(ids.bolt))).toEqual([]);
      expect(await turnOn(as(ids.acme, ids.ada))).toBe(0);
      expect(await turnOn(as(ids.acme))).toBe(0);
      expect(await turnOn(as(ids.acme, ids.cal))).toBe(1);
      await expect(
        database.runtime.pool.query('delete from notification_preferences'),
      ).rejects.toMatchObject({ code: '42501' });
    });

    it.each([
      'update notification_deliveries set delivered_at = now()',
      'delete from notification_deliveries',
    ])('cannot be changed by the runtime role: %s', async (statement) => {
      await expect(
        database.runtime.pool.query(statement),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });

  describe('the relay role', () => {
    it.each([
      'select * from memberships',
      'select * from users',
      'select * from checkpoints',
      'select * from notification_deliveries',
      "insert into outbox_events (organization_id, type, payload) values (gen_random_uuid(), 'x', '{}')",
      "update outbox_events set payload = '{}'",
      "update outbox_events set type = 'x'",
    ])('is refused: %s', async (statement) => {
      await expect(asRelay(statement)).rejects.toMatchObject({ code: '42501' });
    });

    it('cannot put a delivered event back, or delete a pending or recent one', async () => {
      const pending = await event();
      const recent = await event();
      const old = await event();
      await asOwner(
        'update outbox_events set delivered_at = now() where id = $1',
        [recent],
      );
      await asOwner(
        "update outbox_events set delivered_at = now() - interval '15 days' where id = $1",
        [old],
      );

      expect(
        (
          await asRelay(
            'update outbox_events set delivered_at = null where delivered_at is not null',
          )
        ).rowCount,
      ).toBe(0);
      await expect(
        asRelay(
          "update outbox_events set delivered_at = now() - interval '15 days'",
        ),
      ).rejects.toMatchObject({ code: '42501' });
      expect((await asRelay('delete from outbox_events')).rowCount).toBe(1);
      const { rows } = await asOwner(
        'select id from outbox_events order by id',
      );
      expect(rows.map((row: { id: string }) => Number(row.id))).toEqual([
        pending,
        recent,
      ]);
    });
  });

  describe('delivering', () => {
    const none = () => Promise.resolve();
    const pendingIds = async () => {
      const { rows } = await asOwner(
        'select id from outbox_events where delivered_at is null order by id',
      );
      return rows.map((row: { id: string }) => Number(row.id));
    };

    it('marks what was handled, and leaves what failed to be tried again', async () => {
      const first = await event();
      const poisoned = await event('decision.created');
      const third = await event();
      const seen: PendingEvent[] = [];

      const batch = await relay.deliverBatch(
        (one) => {
          seen.push(one);
          return one.id === poisoned
            ? Promise.reject(new Error('boom'))
            : Promise.resolve();
        },
        { after: 0, limit: 10 },
      );

      expect(seen.map(({ id }) => id)).toEqual([first, poisoned, third]);
      expect(seen[0]).toMatchObject({ organizationId: ids.acme, payload: {} });
      expect(batch.failed.map(({ event: one }) => one.id)).toEqual([poisoned]);
      expect(await pendingIds()).toEqual([poisoned]);
    });

    it('takes a batch at a time, after the given id', async () => {
      const first = await event();
      const second = await event();

      expect(
        await relay.deliverBatch(none, { after: first, limit: 1 }),
      ).toMatchObject({ claimed: 1, lastId: second });
      expect(await pendingIds()).toEqual([first]);
    });

    it('skips what another relay holds', async () => {
      const first = await event();
      const second = await event();
      let release!: () => void;
      let holding!: () => void;
      const held = new Promise<void>((resolve) => (holding = resolve));
      const gate = new Promise<void>((resolve) => (release = resolve));
      const slow = relay.deliverBatch(
        async () => {
          holding();
          await gate;
        },
        { after: 0, limit: 1 },
      );
      await held;
      const other: number[] = [];

      await relay.deliverBatch(
        (one) => {
          other.push(one.id);
          return none();
        },
        { after: 0, limit: 10 },
      );
      release();
      await slow;

      expect(other).toEqual([second]);
      expect(await pendingIds()).toEqual([]);
      expect(first).toBeLessThan(second);
    });

    it('is ready only as a role that can mark events delivered', async () => {
      await expect(relay.check()).resolves.toBeUndefined();
      await expect(
        createOutboxRelay(database.runtime.db).check(),
      ).rejects.toThrow('cannot mark outbox events delivered');
    });

    it('prunes only what was delivered over 14 days ago', async () => {
      await event();
      const old = await event();
      await asOwner(
        "update outbox_events set delivered_at = now() - interval '15 days' where id = $1",
        [old],
      );

      expect(await relay.prune()).toBe(1);
      expect(await pendingIds()).toHaveLength(1);
    });
  });
});
