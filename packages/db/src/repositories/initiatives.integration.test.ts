import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DatabaseConnection } from '../client.js';
import { withContext } from '../context.js';
import { memberships, users, type MembershipRole } from '../schema.js';
import { createTestDatabase, type TestDatabase } from '../testing.js';

import {
  createInitiativeRepository,
  type Initiative,
  type InitiativeContext,
  type InitiativeRepository,
  type NewInitiative,
} from './initiatives.js';
import { createOrganizationRepository } from './organizations.js';

describe('initiative repository (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let runtime: DatabaseConnection;
  let repository: InitiativeRepository;

  // Acme: ada (owner), ben (operator), gone (removed). Bolt: bob (owner).
  // cat belongs to Bolt only.
  const ids = {} as Record<
    'ada' | 'ben' | 'gone' | 'bob' | 'cat' | 'acme' | 'bolt',
    string
  >;

  const acting = (user: 'ada' | 'ben' | 'gone' | 'bob' | 'cat') =>
    ({
      userId: ids[user],
      organizationId: user === 'bob' || user === 'cat' ? ids.bolt : ids.acme,
    }) satisfies InitiativeContext;

  async function query<Row>(
    text: string,
    params: unknown[] = [],
  ): Promise<Row[]> {
    return (await owner.pool.query(text, params)).rows as Row[];
  }

  async function createUser(name: string): Promise<string> {
    const [user] = await runtime.db
      .insert(users)
      .values({ email: `${name}@example.com`, name })
      .returning();

    return user!.id;
  }

  async function join(
    organizationId: string,
    userId: string,
    role: MembershipRole,
  ): Promise<void> {
    await withContext(runtime.db, { organizationId }, (tx) =>
      tx.insert(memberships).values({ organizationId, userId, role }),
    );
  }

  async function membershipId(
    organizationId: string,
    userId: string,
  ): Promise<string> {
    const [row] = await query<{ id: string }>(
      'select id from memberships where organization_id = $1 and user_id = $2',
      [organizationId, userId],
    );

    return row!.id;
  }

  async function created(
    user: Parameters<typeof acting>[0],
    input: NewInitiative,
  ): Promise<Initiative> {
    const result = await repository.create(acting(user), input);

    if (!result.ok) {
      throw new Error(`Could not create an initiative: ${result.reason}`);
    }

    return result.initiative;
  }

  /** What the database holds for a name, to prove a refusal wrote nothing. */
  async function writtenFor(name: string) {
    const [stored] = await query<{ count: string }>(
      'select count(*) from initiatives where name = $1',
      [name],
    );
    const [recorded] = await query<{ count: string }>(
      "select count(*) from activity_events where payload->>'name' = $1",
      [name],
    );

    return {
      initiatives: Number(stored!.count),
      events: Number(recorded!.count),
    };
  }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_init_repo_it' });
    ({ owner, runtime } = database);
    repository = createInitiativeRepository(runtime.db);

    for (const name of ['ada', 'ben', 'gone', 'bob', 'cat'] as const) {
      ids[name] = await createUser(name);
    }

    const organizations = createOrganizationRepository(runtime.db);
    const [acme, bolt] = await Promise.all([
      organizations.create(ids.ada, { name: 'Acme', slug: 'acme' }),
      organizations.create(ids.bob, { name: 'Bolt', slug: 'bolt' }),
    ]);

    ids.acme = acme.ok ? acme.organization.id : '';
    ids.bolt = bolt.ok ? bolt.organization.id : '';
    await join(ids.acme, ids.ben, 'operator');
    await join(ids.acme, ids.gone, 'operator');
    await join(ids.bolt, ids.cat, 'contributor');
    await query(
      'update memberships set removed_at = now() where organization_id = $1 and user_id = $2',
      [ids.acme, ids.gone],
    );
  });

  afterAll(async () => {
    await database?.drop();
  });

  describe('create', () => {
    it('applies the defaults and records who did it, in one transaction', async () => {
      const initiative = await created('ada', { name: 'Launch' });

      expect(initiative).toMatchObject({
        name: 'Launch',
        status: 'planned',
        startDate: null,
        dueDate: null,
        ownerUserId: null,
      });
      expect(initiative.id).toMatch(/^[0-9a-f-]{36}$/);

      const [row] = await query<{
        organization_id: string;
        owner_membership_id: string | null;
      }>(
        'select organization_id, owner_membership_id from initiatives where id = $1',
        [initiative.id],
      );

      expect(row).toEqual({
        organization_id: ids.acme,
        owner_membership_id: null,
      });

      const activity = await query<Record<string, unknown>>(
        'select type, subject_type, subject_id, actor_membership_id, payload from activity_events where organization_id = $1 and subject_id = $2',
        [ids.acme, initiative.id],
      );

      expect(activity).toEqual([
        {
          type: 'initiative.created',
          subject_type: 'initiative',
          subject_id: initiative.id,
          actor_membership_id: await membershipId(ids.acme, ids.ada),
          payload: {
            name: 'Launch',
            status: 'planned',
            startDate: null,
            dueDate: null,
            ownerUserId: null,
          },
        },
      ]);

      const outbox = await query<Record<string, unknown>>(
        "select type, actor_user_id, payload from outbox_events where organization_id = $1 and payload->>'initiativeId' = $2",
        [ids.acme, initiative.id],
      );

      expect(outbox).toEqual([
        {
          type: 'initiative.created',
          actor_user_id: ids.ada,
          payload: { initiativeId: initiative.id },
        },
      ]);
    });

    it('stores the status, the dates, and an active member as owner', async () => {
      const initiative = await created('ada', {
        name: 'Migration',
        status: 'active',
        startDate: '2026-01-05',
        dueDate: '2026-01-05',
        ownerUserId: ids.ben,
      });

      expect(initiative).toMatchObject({
        status: 'active',
        startDate: '2026-01-05',
        dueDate: '2026-01-05',
        ownerUserId: ids.ben,
      });

      const [row] = await query<{ owner_membership_id: string }>(
        'select owner_membership_id from initiatives where id = $1',
        [initiative.id],
      );

      expect(row!.owner_membership_id).toBe(
        await membershipId(ids.acme, ids.ben),
      );

      const [listed] = (
        await repository.list(acting('ada'), { limit: 100 })
      ).filter((item) => item.id === initiative.id);

      expect(listed).toMatchObject({ ownerUserId: ids.ben });
    });

    it('generates the id itself and never takes one from the caller', async () => {
      const wanted = randomUUID();
      // The type has no `id`; this is a caller that ignores the type.
      const initiative = await created('ada', {
        name: 'Sneaky',
        id: wanted,
      } as NewInitiative);

      expect(initiative.id).not.toBe(wanted);
      expect(
        await query('select 1 from initiatives where id = $1', [wanted]),
      ).toHaveLength(0);
    });

    it.each([
      ['a user that does not exist', () => randomUUID()],
      ["a member of another organization's", () => ids.cat],
      ['a member who was removed', () => ids.gone],
    ])('refuses %s as the owner and writes nothing', async (_, pick) => {
      const name = `Owned by ${_}`;

      await expect(
        repository.create(acting('ada'), { name, ownerUserId: pick() }),
      ).resolves.toEqual({
        ok: false,
        reason: 'invalid',
        problems: ['owner_not_active_member'],
      });
      expect(await writtenFor(name)).toEqual({ initiatives: 0, events: 0 });
    });

    it('refuses a due date before the start date, and names every problem at once', async () => {
      await expect(
        repository.create(acting('ada'), {
          name: 'Backwards',
          startDate: '2026-03-02',
          dueDate: '2026-03-01',
        }),
      ).resolves.toEqual({
        ok: false,
        reason: 'invalid',
        problems: ['dates_out_of_order'],
      });
      await expect(
        repository.create(acting('ada'), {
          name: 'Backwards',
          startDate: '2026-03-02',
          dueDate: '2026-03-01',
          ownerUserId: ids.gone,
        }),
      ).resolves.toEqual({
        ok: false,
        reason: 'invalid',
        problems: ['owner_not_active_member', 'dates_out_of_order'],
      });
      expect(await writtenFor('Backwards')).toEqual({
        initiatives: 0,
        events: 0,
      });
    });

    it.each([
      ['a member who was removed', 'gone' as const],
      ['a user who never belonged', 'cat' as const],
    ])('refuses %s as the actor and writes nothing', async (_, user) => {
      const name = `Acted by ${_}`;

      await expect(
        repository.create(
          { userId: ids[user], organizationId: ids.acme },
          { name },
        ),
      ).resolves.toEqual({ ok: false, reason: 'not_a_member' });
      expect(await writtenFor(name)).toEqual({ initiatives: 0, events: 0 });
    });

    it('leaves no initiative and no outbox event when the activity row cannot be written', async () => {
      // A trigger that refuses the activity row stands in for any failure
      // after the initiative was inserted. It lives in this test database only.
      await query(`create function refuse_activity() returns trigger
        language plpgsql as $$ begin raise exception 'refused'; end $$`);
      await query(
        'create trigger refuse_activity before insert on activity_events for each row execute function refuse_activity()',
      );

      try {
        await expect(
          repository.create(acting('ada'), { name: 'Rolled back' }),
        ).rejects.toThrow();
      } finally {
        await query('drop trigger refuse_activity on activity_events');
        await query('drop function refuse_activity()');
      }

      expect(await writtenFor('Rolled back')).toEqual({
        initiatives: 0,
        events: 0,
      });
      // Every initiative has exactly one creation event, and no event is left
      // over for one that was rolled back.
      const [initiativeCount] = await query<{ count: string }>(
        'select count(*) from initiatives',
      );
      const [eventCount] = await query<{ count: string }>(
        "select count(*) from outbox_events where type = 'initiative.created'",
      );

      expect(eventCount!.count).toBe(initiativeCount!.count);
    });
  });

  describe('list', () => {
    /** Every initiative of an organization, read a page at a time. */
    async function readAll(
      context: InitiativeContext,
      limit: number,
      firstKey: readonly [string, string] | null = null,
    ): Promise<Initiative[]> {
      const seen: Initiative[] = [];
      let after = firstKey;

      for (;;) {
        const rows = await repository.list(context, { limit, after });

        seen.push(...rows);

        if (rows.length < limit) {
          return seen;
        }

        const last = rows[rows.length - 1]!;

        after = [last.name, last.id];
      }
    }

    it('pages through one organization in name order, with ties by id', async () => {
      // Created in an order that contradicts the name order, with a tie that
      // straddles a page boundary.
      for (const name of ['Zeta', 'Alpha', 'Tie', 'Tie', 'Mid']) {
        await created('ben', { name: `list-${name}` });
      }

      const all = (await readAll(acting('ada'), 2)).filter((item) =>
        item.name.startsWith('list-'),
      );
      const expected = [...all].sort(
        (a, b) =>
          a.name.localeCompare(b.name) ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );

      expect(all.map((item) => item.name)).toEqual([
        'list-Alpha',
        'list-Mid',
        'list-Tie',
        'list-Tie',
        'list-Zeta',
      ]);
      expect(all.map((item) => item.id)).toEqual(
        expected.map((item) => item.id),
      );
      expect(new Set(all.map((item) => item.id)).size).toBe(all.length);
    });

    it('filters by organization in its own query, with row-level security out of the way', async () => {
      // The owner connection bypasses row-level security, so only the
      // query's own organization filter keeps Bolt's rows out of Acme's list.
      const unprotected = createInitiativeRepository(owner.db);
      const [bolt] = [await created('bob', { name: 'list-Bolt bypass' })];
      const acme = await unprotected.list(acting('ada'), { limit: 100 });
      const boltIds = (
        await query<{ id: string }>(
          'select id from initiatives where organization_id = $1',
          [ids.bolt],
        )
      ).map((row) => row.id);

      expect(boltIds).toContain(bolt!.id);
      expect(acme.length).toBeGreaterThan(0);
      expect(acme.filter((item) => boltIds.includes(item.id))).toEqual([]);
    });

    it("never lists another organization's initiatives, even from its cursor", async () => {
      const theirs = await created('bob', { name: 'list-Bolt only' });
      const acme = await readAll(acting('ada'), 3);
      const bolt = await readAll(acting('bob'), 3);

      expect(acme.map((item) => item.id)).not.toContain(theirs.id);
      expect(bolt.map((item) => item.name)).toContain('list-Bolt only');
      expect(acme.map((item) => item.name)).not.toContain('list-Bolt only');

      // A cursor taken from Bolt's row, used on Acme, still lists only Acme.
      const resumed = await readAll(acting('ada'), 3, [theirs.name, theirs.id]);

      expect(resumed.map((item) => item.id)).not.toContain(theirs.id);
      expect(resumed.every((item) => item.name > theirs.name)).toBe(true);
    });
  });
});
