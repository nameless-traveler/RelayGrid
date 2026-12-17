import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DatabaseConnection } from '../client.js';
import { withContext } from '../context.js';
import { memberships, users, type MembershipRole } from '../schema.js';
import { createTestDatabase, type TestDatabase } from '../testing.js';

import { createInitiativeRepository } from './initiatives.js';
import { createOrganizationRepository } from './organizations.js';
import {
  createWorkstreamRepository,
  type NewWorkstream,
  type Workstream,
  type WorkstreamContext,
  type WorkstreamRepository,
} from './workstreams.js';

describe('workstream repository (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let runtime: DatabaseConnection;
  let repository: WorkstreamRepository;

  // Acme: ada (owner), ben (operator), gone (removed). Bolt: bob (owner).
  const ids = {} as Record<
    | 'ada'
    | 'ben'
    | 'gone'
    | 'bob'
    | 'acme'
    | 'bolt'
    | 'acmeInitiative'
    | 'boltInitiative'
    | 'otherInitiative',
    string
  >;

  const acting = (user: 'ada' | 'ben' | 'gone' | 'bob') =>
    ({
      userId: ids[user],
      organizationId: user === 'bob' ? ids.bolt : ids.acme,
    }) satisfies WorkstreamContext;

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
    initiativeId: string,
    input: NewWorkstream,
  ): Promise<Workstream> {
    const result = await repository.create(acting(user), initiativeId, input);

    if (!result.ok) {
      throw new Error(`Could not create a workstream: ${result.reason}`);
    }

    return result.workstream;
  }

  /** What the database holds for a name, to prove a refusal wrote nothing. */
  async function writtenFor(name: string) {
    const [stored] = await query<{ count: string }>(
      'select count(*) from workstreams where name = $1',
      [name],
    );
    const [recorded] = await query<{ count: string }>(
      "select count(*) from activity_events where payload->>'name' = $1",
      [name],
    );

    return {
      workstreams: Number(stored!.count),
      events: Number(recorded!.count),
    };
  }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_ws_repo_it' });
    ({ owner, runtime } = database);
    repository = createWorkstreamRepository(runtime.db);

    for (const name of ['ada', 'ben', 'gone', 'bob'] as const) {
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
    await query(
      'update memberships set removed_at = now() where organization_id = $1 and user_id = $2',
      [ids.acme, ids.gone],
    );

    const initiatives = createInitiativeRepository(runtime.db);
    const made = async (user: 'ada' | 'bob', name: string) => {
      const result = await initiatives.create(acting(user), { name });

      return result.ok ? result.initiative.id : '';
    };

    ids.acmeInitiative = await made('ada', 'Acme initiative');
    ids.otherInitiative = await made('ada', 'Another Acme initiative');
    ids.boltInitiative = await made('bob', 'Bolt initiative');
  });

  afterAll(async () => {
    await database?.drop();
  });

  describe('create', () => {
    it('records who did it, in one transaction', async () => {
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'Docks',
      });

      expect(workstream).toMatchObject({
        initiativeId: ids.acmeInitiative,
        name: 'Docks',
        ownerUserId: null,
      });
      expect(workstream.id).toMatch(/^[0-9a-f-]{36}$/);

      const [row] = await query<Record<string, unknown>>(
        'select organization_id, initiative_id, owner_membership_id from workstreams where id = $1',
        [workstream.id],
      );

      expect(row).toEqual({
        organization_id: ids.acme,
        initiative_id: ids.acmeInitiative,
        owner_membership_id: null,
      });

      const activity = await query<Record<string, unknown>>(
        'select type, subject_type, subject_id, actor_membership_id, payload from activity_events where organization_id = $1 and subject_id = $2',
        [ids.acme, workstream.id],
      );

      expect(activity).toEqual([
        {
          type: 'workstream.created',
          subject_type: 'workstream',
          subject_id: workstream.id,
          actor_membership_id: await membershipId(ids.acme, ids.ada),
          payload: {
            name: 'Docks',
            initiativeId: ids.acmeInitiative,
            ownerUserId: null,
          },
        },
      ]);

      const outbox = await query<Record<string, unknown>>(
        "select type, actor_user_id, payload from outbox_events where organization_id = $1 and payload->>'workstreamId' = $2",
        [ids.acme, workstream.id],
      );

      expect(outbox).toEqual([
        {
          type: 'workstream.created',
          actor_user_id: ids.ada,
          payload: {
            workstreamId: workstream.id,
            initiativeId: ids.acmeInitiative,
          },
        },
      ]);
    });

    it('stores an active member as owner, and reports the owner as a user', async () => {
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'Customs',
        ownerUserId: ids.ben,
      });

      expect(workstream.ownerUserId).toBe(ids.ben);

      const [row] = await query<{ owner_membership_id: string }>(
        'select owner_membership_id from workstreams where id = $1',
        [workstream.id],
      );

      expect(row!.owner_membership_id).toBe(
        await membershipId(ids.acme, ids.ben),
      );
    });

    it('generates the id itself and never takes one from the caller', async () => {
      const chosen = randomUUID();
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'Own id',
        id: chosen,
      } as NewWorkstream);

      expect(workstream.id).not.toBe(chosen);
      expect(
        await query('select 1 from workstreams where id = $1', [chosen]),
      ).toEqual([]);
    });

    it('refuses an owner who is removed, from another organization, or unknown, and writes nothing', async () => {
      for (const ownerUserId of [ids.gone, ids.bob, randomUUID()]) {
        await expect(
          repository.create(acting('ada'), ids.acmeInitiative, {
            name: 'Bad owner',
            ownerUserId,
          }),
        ).resolves.toEqual({
          ok: false,
          reason: 'invalid',
          problems: ['owner_not_active_member'],
        });
      }

      expect(await writtenFor('Bad owner')).toEqual({
        workstreams: 0,
        events: 0,
      });
    });

    it("answers not_found for another organization's initiative and for an unknown id, and writes nothing", async () => {
      for (const initiativeId of [ids.boltInitiative, randomUUID()]) {
        await expect(
          repository.create(acting('ada'), initiativeId, {
            name: 'Wrong initiative',
          }),
        ).resolves.toEqual({ ok: false, reason: 'not_found' });
      }

      expect(await writtenFor('Wrong initiative')).toEqual({
        workstreams: 0,
        events: 0,
      });
    });

    it('filters the initiative by organization in its own query, with row-level security out of the way', async () => {
      // The owner connection bypasses row-level security, so only the
      // query's own organization filter hides Bolt's initiative from Acme.
      const unprotected = createWorkstreamRepository(owner.db);

      await expect(
        unprotected.create(acting('ada'), ids.boltInitiative, {
          name: 'Bypass',
        }),
      ).resolves.toEqual({ ok: false, reason: 'not_found' });
      expect(await writtenFor('Bypass')).toEqual({
        workstreams: 0,
        events: 0,
      });
    });

    it('refuses a member who was removed, and writes nothing', async () => {
      await expect(
        repository.create(acting('gone'), ids.acmeInitiative, {
          name: 'By a removed member',
        }),
      ).resolves.toEqual({ ok: false, reason: 'not_a_member' });
      expect(await writtenFor('By a removed member')).toEqual({
        workstreams: 0,
        events: 0,
      });
    });

    it('leaves no workstream and no outbox event when the activity row cannot be written', async () => {
      // A trigger that refuses the activity row stands in for any failure
      // after the workstream was inserted. It lives in this test database only.
      await query(`create function refuse_activity() returns trigger
        language plpgsql as $$ begin raise exception 'refused'; end $$`);
      await query(
        'create trigger refuse_activity before insert on activity_events for each row execute function refuse_activity()',
      );

      try {
        await expect(
          repository.create(acting('ada'), ids.acmeInitiative, {
            name: 'Rolled back',
          }),
        ).rejects.toThrow();
      } finally {
        await query('drop trigger refuse_activity on activity_events');
        await query('drop function refuse_activity()');
      }

      expect(await writtenFor('Rolled back')).toEqual({
        workstreams: 0,
        events: 0,
      });

      const [workstreamCount] = await query<{ count: string }>(
        'select count(*) from workstreams',
      );
      const [eventCount] = await query<{ count: string }>(
        "select count(*) from outbox_events where type = 'workstream.created'",
      );

      expect(eventCount!.count).toBe(workstreamCount!.count);
    });
  });

  describe('list', () => {
    /** Every workstream of an initiative, read a page at a time. */
    async function readAll(
      context: WorkstreamContext,
      initiativeId: string,
      limit: number,
      firstKey: readonly [string, string] | null = null,
    ): Promise<Workstream[]> {
      const seen: Workstream[] = [];
      let after = firstKey;

      for (;;) {
        const rows = await repository.list(context, initiativeId, {
          limit,
          after,
        });

        if (!rows) {
          throw new Error('The initiative was not found.');
        }

        seen.push(...rows);

        if (rows.length < limit) {
          return seen;
        }

        const last = rows[rows.length - 1]!;

        after = [last.name, last.id];
      }
    }

    it('pages through one initiative in name order, with ties by id, and shows only its own workstreams', async () => {
      // Created in an order that contradicts the name order, with a tie that
      // straddles a page boundary, and one in another initiative.
      for (const name of ['Zeta', 'Alpha', 'Tie', 'Tie', 'Mid']) {
        await created('ben', ids.otherInitiative, { name: `list-${name}` });
      }

      await created('ben', ids.acmeInitiative, { name: 'list-Elsewhere' });

      const all = await readAll(acting('ada'), ids.otherInitiative, 2);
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
      expect(
        all.every((item) => item.initiativeId === ids.otherInitiative),
      ).toBe(true);
    });

    it('returns the owner as a user id, or null when nobody owns it', async () => {
      const owned = await created('ada', ids.otherInitiative, {
        name: 'owner-with',
        ownerUserId: ids.ben,
      });
      const unowned = await created('ada', ids.otherInitiative, {
        name: 'owner-without',
      });
      const all = await readAll(acting('ada'), ids.otherInitiative, 100);

      expect(all.find((item) => item.id === owned.id)?.ownerUserId).toBe(
        ids.ben,
      );
      expect(
        all.find((item) => item.id === unowned.id)?.ownerUserId,
      ).toBeNull();
    });

    it("answers null for another organization's initiative and for an unknown id", async () => {
      for (const initiativeId of [ids.boltInitiative, randomUUID()]) {
        await expect(
          repository.list(acting('ada'), initiativeId, { limit: 10 }),
        ).resolves.toBeNull();
      }
    });

    it('filters by organization in its own query, with row-level security out of the way', async () => {
      // The owner connection bypasses row-level security, so only the
      // query's own organization filter hides Bolt's initiative from Acme.
      const unprotected = createWorkstreamRepository(owner.db);
      const theirs = await created('bob', ids.boltInitiative, {
        name: 'list-Bolt only',
      });

      await expect(
        unprotected.list(acting('ada'), ids.boltInitiative, { limit: 10 }),
      ).resolves.toBeNull();
      await expect(
        unprotected.list(acting('bob'), ids.boltInitiative, { limit: 10 }),
      ).resolves.toEqual([theirs]);
    });

    it("never lists another organization's workstreams, even from its cursor", async () => {
      const theirs = await created('bob', ids.boltInitiative, {
        name: 'list-Bolt cursor',
      });
      const acme = await readAll(acting('ada'), ids.otherInitiative, 3);

      expect(acme.map((item) => item.id)).not.toContain(theirs.id);

      // A cursor taken from Bolt's row, used on Acme, still lists only Acme.
      const resumed = await readAll(acting('ada'), ids.otherInitiative, 3, [
        theirs.name,
        theirs.id,
      ]);

      expect(resumed.map((item) => item.id)).not.toContain(theirs.id);
      expect(resumed.every((item) => item.name > theirs.name)).toBe(true);
    });
  });

  describe('find', () => {
    it('returns one workstream of the initiative, with its owner as a user id', async () => {
      const owned = await created('ada', ids.acmeInitiative, {
        name: 'find-owned',
        ownerUserId: ids.ben,
      });
      const unowned = await created('ada', ids.acmeInitiative, {
        name: 'find-unowned',
      });

      await expect(
        repository.find(acting('ada'), ids.acmeInitiative, owned.id),
      ).resolves.toEqual(owned);
      await expect(
        repository.find(acting('ada'), ids.acmeInitiative, unowned.id),
      ).resolves.toMatchObject({ id: unowned.id, ownerUserId: null });
    });

    it("answers null for another organization's workstream, for one asked under the wrong initiative, and for an unknown id", async () => {
      const mine = await created('ada', ids.acmeInitiative, {
        name: 'find-mine',
      });
      const theirs = await created('bob', ids.boltInitiative, {
        name: 'find-theirs',
      });

      for (const [context, initiativeId, id] of [
        [acting('ada'), ids.boltInitiative, theirs.id],
        [acting('bob'), ids.boltInitiative, mine.id],
        [acting('ada'), ids.otherInitiative, mine.id],
        [acting('ada'), ids.acmeInitiative, randomUUID()],
      ] as const) {
        await expect(
          repository.find(context, initiativeId, id),
        ).resolves.toBeNull();
      }
    });

    it('filters by organization in its own query, with row-level security out of the way', async () => {
      const theirs = await created('bob', ids.boltInitiative, {
        name: 'find-bypass',
      });
      const unprotected = createWorkstreamRepository(owner.db);

      await expect(
        unprotected.find(acting('ada'), ids.boltInitiative, theirs.id),
      ).resolves.toBeNull();
    });
  });

  describe('update', () => {
    /** What the database holds for a workstream and the events about it. */
    async function stored(id: string) {
      const [row] = await query<{
        name: string;
        owner_membership_id: string | null;
        initiative_id: string;
        created_at: Date;
        updated_at: Date;
      }>(
        'select name, owner_membership_id, initiative_id, created_at, updated_at from workstreams where id = $1',
        [id],
      );
      const activity = await query<{
        type: string;
        actor: string;
        payload: unknown;
      }>(
        `select e.type, m.user_id as actor, e.payload
           from activity_events e join memberships m on m.id = e.actor_membership_id
          where e.subject_id = $1 order by e.created_at, e.id`,
        [id],
      );
      const outbox = await query<{ type: string; payload: unknown }>(
        "select type, payload from outbox_events where payload->>'workstreamId' = $1 order by created_at, id",
        [id],
      );

      return { row: row!, activity, outbox };
    }

    it('changes the name, and records the old and new value as the caller', async () => {
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'upd-before',
      });
      const result = await repository.update(
        acting('ben'),
        ids.acmeInitiative,
        workstream.id,
        { name: 'upd-after' },
      );

      expect(result).toMatchObject({
        ok: true,
        workstream: {
          id: workstream.id,
          initiativeId: ids.acmeInitiative,
          name: 'upd-after',
          ownerUserId: null,
        },
      });

      const after = await stored(workstream.id);

      expect(after.row.name).toBe('upd-after');
      expect(after.row.updated_at.getTime()).toBeGreaterThan(
        after.row.created_at.getTime(),
      );
      expect(after.activity.at(-1)).toEqual({
        type: 'workstream.updated',
        actor: ids.ben,
        payload: { changes: { name: { from: 'upd-before', to: 'upd-after' } } },
      });
      expect(after.outbox.at(-1)).toEqual({
        type: 'workstream.updated',
        payload: {
          workstreamId: workstream.id,
          initiativeId: ids.acmeInitiative,
          changedFields: ['name'],
        },
      });
    });

    it('sets an owner, then clears it with null, recording each change', async () => {
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'upd-owner',
      });
      const set = await repository.update(
        acting('ada'),
        ids.acmeInitiative,
        workstream.id,
        { ownerUserId: ids.ben },
      );

      expect(set).toMatchObject({
        ok: true,
        workstream: { ownerUserId: ids.ben },
      });
      expect((await stored(workstream.id)).row.owner_membership_id).toBe(
        await membershipId(ids.acme, ids.ben),
      );

      const cleared = await repository.update(
        acting('ada'),
        ids.acmeInitiative,
        workstream.id,
        { ownerUserId: null },
      );
      const after = await stored(workstream.id);

      expect(cleared).toMatchObject({
        ok: true,
        workstream: { ownerUserId: null },
      });
      expect(after.row.owner_membership_id).toBeNull();
      expect(after.activity.map((event) => event.payload)).toEqual([
        expect.objectContaining({ name: 'upd-owner' }),
        { changes: { ownerUserId: { from: null, to: ids.ben } } },
        { changes: { ownerUserId: { from: ids.ben, to: null } } },
      ]);
    });

    it('writes nothing when no value would change', async () => {
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'upd-same',
        ownerUserId: ids.ben,
      });
      const before = await stored(workstream.id);
      const result = await repository.update(
        acting('ada'),
        ids.acmeInitiative,
        workstream.id,
        { name: 'upd-same', ownerUserId: ids.ben },
      );
      const after = await stored(workstream.id);

      expect(result).toEqual({ ok: true, workstream });
      expect(after).toEqual(before);
    });

    it('refuses an owner who is removed, from another organization, or unknown, and changes nothing', async () => {
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'upd-bad-owner',
      });
      const before = await stored(workstream.id);

      for (const ownerUserId of [ids.gone, ids.bob, randomUUID()]) {
        await expect(
          repository.update(acting('ada'), ids.acmeInitiative, workstream.id, {
            name: 'upd-not-applied',
            ownerUserId,
          }),
        ).resolves.toEqual({
          ok: false,
          reason: 'invalid',
          problems: ['owner_not_active_member'],
        });
      }

      expect(await stored(workstream.id)).toEqual(before);
    });

    it('does not check an owner again when the owner is not being changed', async () => {
      const late = await createUser('late');

      await join(ids.acme, late, 'contributor');

      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'upd-late',
        ownerUserId: late,
      });

      await query(
        'update memberships set removed_at = now() where organization_id = $1 and user_id = $2',
        [ids.acme, late],
      );

      const result = await repository.update(
        acting('ada'),
        ids.acmeInitiative,
        workstream.id,
        { name: 'upd-late-renamed' },
      );

      expect(result).toMatchObject({
        ok: true,
        workstream: { name: 'upd-late-renamed', ownerUserId: late },
      });
    });

    it("answers not_found for another organization's workstream, for one under the wrong initiative, and for an unknown id, and changes nothing", async () => {
      const mine = await created('ada', ids.acmeInitiative, {
        name: 'upd-mine',
      });
      const theirs = await created('bob', ids.boltInitiative, {
        name: 'upd-theirs',
      });

      for (const [context, initiativeId, id] of [
        [acting('ada'), ids.boltInitiative, theirs.id],
        [acting('bob'), ids.boltInitiative, mine.id],
        [acting('ada'), ids.otherInitiative, mine.id],
        [acting('ada'), ids.acmeInitiative, randomUUID()],
      ] as const) {
        await expect(
          repository.update(context, initiativeId, id, { name: 'upd-hijack' }),
        ).resolves.toEqual({ ok: false, reason: 'not_found' });
      }

      expect((await stored(mine.id)).row.name).toBe('upd-mine');
      expect((await stored(theirs.id)).row.name).toBe('upd-theirs');
      expect((await writtenFor('upd-hijack')).events).toBe(0);
    });

    it('filters by organization in its own query, with row-level security out of the way', async () => {
      const theirs = await created('bob', ids.boltInitiative, {
        name: 'upd-bypass',
      });
      const unprotected = createWorkstreamRepository(owner.db);

      await expect(
        unprotected.update(acting('ada'), ids.boltInitiative, theirs.id, {
          name: 'upd-bypass-changed',
        }),
      ).resolves.toEqual({ ok: false, reason: 'not_found' });
      expect((await stored(theirs.id)).row.name).toBe('upd-bypass');
    });

    it('refuses a member who was removed, and changes nothing', async () => {
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'upd-removed-actor',
      });

      await expect(
        repository.update(acting('gone'), ids.acmeInitiative, workstream.id, {
          name: 'upd-by-removed',
        }),
      ).resolves.toEqual({ ok: false, reason: 'not_a_member' });
      expect((await stored(workstream.id)).row.name).toBe('upd-removed-actor');
    });

    it('runs edits to one workstream one after the other, each recording what it replaced', async () => {
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'upd-original',
      });
      // Another transaction holds the row; the update must wait for it and
      // then read what it left, not what was there when the update began.
      const external = await owner.pool.connect();

      try {
        await external.query('begin');
        await external.query(
          'select 1 from workstreams where id = $1 for update',
          [workstream.id],
        );

        const pending = repository.update(
          acting('ada'),
          ids.acmeInitiative,
          workstream.id,
          { name: 'upd-edited' },
        );

        await new Promise((resolve) => setTimeout(resolve, 300));
        await external.query(
          "update workstreams set name = 'upd-external' where id = $1",
          [workstream.id],
        );
        await external.query('commit');
        await expect(pending).resolves.toMatchObject({ ok: true });
      } finally {
        external.release();
      }

      const after = await stored(workstream.id);

      expect(after.row.name).toBe('upd-edited');
      expect(after.activity.at(-1)?.payload).toEqual({
        changes: { name: { from: 'upd-external', to: 'upd-edited' } },
      });
    });

    it('leaves the workstream, its events, and its outbox row untouched when the activity row cannot be written', async () => {
      const workstream = await created('ada', ids.acmeInitiative, {
        name: 'upd-rollback',
      });
      const before = await stored(workstream.id);

      // A trigger that refuses the activity row stands in for any failure
      // after the workstream was changed. It lives in this test database only.
      await query(`create function refuse_activity() returns trigger
        language plpgsql as $$ begin raise exception 'refused'; end $$`);
      await query(
        'create trigger refuse_activity before insert on activity_events for each row execute function refuse_activity()',
      );

      try {
        await expect(
          repository.update(acting('ada'), ids.acmeInitiative, workstream.id, {
            name: 'upd-rolled-back',
          }),
        ).rejects.toThrow();
      } finally {
        await query('drop trigger refuse_activity on activity_events');
        await query('drop function refuse_activity()');
      }

      expect(await stored(workstream.id)).toEqual(before);
    });
  });
});
