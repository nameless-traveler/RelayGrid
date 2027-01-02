import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DatabaseConnection } from '../client.js';
import { withContext } from '../context.js';
import { memberships, users, type MembershipRole } from '../schema.js';
import { createTestDatabase, type TestDatabase } from '../testing.js';

import {
  createActivityRepository,
  type ActivityContext,
  type ActivityListing,
  type ActivityRepository,
  type ActivityRow,
} from './activity.js';
import { createInitiativeRepository } from './initiatives.js';
import { createOrganizationRepository } from './organizations.js';

describe('activity repository (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let runtime: DatabaseConnection;
  let repository: ActivityRepository;
  let initiatives: ReturnType<typeof createInitiativeRepository>;

  // Acme: ada (owner), ben (operator), gone (operator, removed later).
  // Bolt: bob (owner).
  const ids = {} as Record<
    'ada' | 'ben' | 'gone' | 'bob' | 'acme' | 'bolt',
    string
  >;

  const acting = (user: 'ada' | 'ben' | 'gone' | 'bob') =>
    ({
      userId: ids[user],
      organizationId: user === 'bob' ? ids.bolt : ids.acme,
    }) satisfies ActivityContext;

  async function query<Row>(text: string, params: unknown[] = []) {
    return (await owner.pool.query(text, params)).rows as Row[];
  }

  async function createUser(name: string): Promise<string> {
    const [user] = await runtime.db
      .insert(users)
      .values({ email: `${name}@example.com`, name })
      .returning();

    return user!.id;
  }

  async function join(userId: string, role: MembershipRole): Promise<void> {
    await withContext(runtime.db, { organizationId: ids.acme }, (tx) =>
      tx.insert(memberships).values({ organizationId: ids.acme, userId, role }),
    );
  }

  async function membershipId(userId: string): Promise<string> {
    const [row] = await query<{ id: string }>(
      'select id from memberships where user_id = $1 and organization_id in ($2, $3)',
      [userId, ids.acme, ids.bolt],
    );

    return row!.id;
  }

  async function initiativeId(
    user: 'ada' | 'ben' | 'bob',
    name: string,
  ): Promise<string> {
    const result = await initiatives.create(acting(user), { name });

    if (!result.ok) {
      throw new Error(`Could not create an initiative: ${result.reason}`);
    }

    return result.initiative.id;
  }

  /** Events written as the owner, to control how they fall in time. The database stamps each with now(). */
  async function insertNotes(
    count: number,
    { oneTransaction }: { oneTransaction: boolean },
  ): Promise<void> {
    const actor = await membershipId(ids.ada);
    const client = await owner.pool.connect();

    try {
      if (oneTransaction) await client.query('begin');
      for (let i = 0; i < count; i++) {
        await client.query(
          `insert into activity_events (organization_id, actor_membership_id, subject_type, subject_id, type)
           values ($1, $2, 'note', $3, 'note.added')`,
          [ids.acme, actor, randomUUID()],
        );
      }
      if (oneTransaction) await client.query('commit');
    } finally {
      client.release();
    }
  }

  /** Every page of a listing, following the cursor the way the API does. */
  async function readAll(
    context: ActivityContext,
    pageSize: number,
    filters: Pick<ActivityListing, 'subjectType' | 'subjectId'> = {},
  ): Promise<ActivityRow[]> {
    const all: ActivityRow[] = [];
    let after: ActivityListing['after'] = null;

    for (;;) {
      const rows: readonly ActivityRow[] = await repository.list(context, {
        ...filters,
        limit: pageSize + 1,
        after,
      });

      all.push(...rows.slice(0, pageSize));

      if (rows.length <= pageSize) return all;

      const last: ActivityRow = rows[pageSize - 1]!;

      after = [last.createdAtMicros, last.id];
    }
  }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_activity_it' });
    ({ owner, runtime } = database);
    repository = createActivityRepository(runtime.db);
    initiatives = createInitiativeRepository(runtime.db);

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
    await join(ids.ben, 'operator');
    await join(ids.gone, 'operator');
  });

  afterAll(async () => {
    await database?.drop();
  });

  it('lists what members did, newest first, with the actor and the details', async () => {
    const id = await initiativeId('ada', 'Feed one');

    await initiatives.update(acting('ben'), id, { status: 'active' });

    const rows = await repository.list(acting('ada'), {
      limit: 10,
      subjectId: id,
    });

    expect(rows.map((row) => [row.type, row.actorUserId])).toEqual([
      ['initiative.updated', ids.ben],
      ['initiative.created', ids.ada],
    ]);
    expect(rows[0]).toMatchObject({
      subjectType: 'initiative',
      subjectId: id,
      payload: { changes: { status: { from: 'planned', to: 'active' } } },
    });
    expect(rows[0]!.createdAtMicros).toBeGreaterThan(rows[1]!.createdAtMicros);
    // The exact time and the Date are the same instant, to the millisecond.
    expect(Math.floor(rows[0]!.createdAtMicros / 1000)).toBe(
      rows[0]!.createdAt.getTime(),
    );
  });

  it('names a record as it is called today, and a member, and nothing else', async () => {
    const id = await initiativeId('ada', 'Before the rename');
    const member = await membershipId(ids.ben);
    const note = randomUUID();

    await initiatives.update(acting('ada'), id, { name: 'After the rename' });
    await query(
      `insert into activity_events (organization_id, actor_membership_id, subject_type, subject_id, type)
       values ($1, $2, 'member', $3, 'member.joined'), ($1, $2, 'note', $4, 'note.added')`,
      [ids.acme, member, member, note],
    );

    const named = async (subjectId: string) =>
      (await repository.list(acting('ada'), { limit: 10, subjectId })).map(
        (row) => row.subjectName,
      );

    // Both events of the record carry the name it has now.
    expect(await named(id)).toEqual(['After the rename', 'After the rename']);
    expect(await named(member)).toEqual(['ben']);
    expect(await named(note)).toEqual([null]);
  });

  it('filters by subject type, by subject id, or by both', async () => {
    const first = await initiativeId('ada', 'Filter one');
    const second = await initiativeId('ada', 'Filter two');
    const ofSubject = async (filters: Parameters<typeof readAll>[2]) =>
      (await readAll(acting('ada'), 50, filters)).map((row) => row.subjectId);

    expect(await ofSubject({ subjectId: first })).toEqual([first]);
    expect(
      await ofSubject({ subjectType: 'initiative', subjectId: second }),
    ).toEqual([second]);
    expect(await ofSubject({ subjectType: 'initiative' })).toEqual(
      expect.arrayContaining([first, second]),
    );
    expect(await ofSubject({ subjectType: 'workstream' })).toEqual([]);
    // Right id, wrong type: nothing.
    expect(await ofSubject({ subjectType: 'note', subjectId: first })).toEqual(
      [],
    );
  });

  it("never lists another organization's events, whatever the filter says", async () => {
    const theirs = await initiativeId('bob', 'Bolt only');
    const unfiltered = await readAll(acting('ada'), 50);

    expect(unfiltered.map((row) => row.subjectId)).not.toContain(theirs);
    expect(await readAll(acting('ada'), 50, { subjectId: theirs })).toEqual([]);
    expect(
      (await readAll(acting('bob'), 50, { subjectId: theirs })).map(
        (row) => row.type,
      ),
    ).toEqual(['initiative.created']);
  });

  it('filters by organization in its own query, with row-level security out of the way', async () => {
    // The owner connection bypasses row-level security, so only the query's
    // own organization filter keeps Bolt's events out of Acme's feed.
    const theirs = await initiativeId('bob', 'Bolt bypass');
    const unprotected = createActivityRepository(owner.db);
    const feed = await unprotected.list(acting('ada'), { limit: 500 });

    expect(feed.length).toBeGreaterThan(0);
    expect(feed.map((row) => row.subjectId)).not.toContain(theirs);
  });

  it('keeps an event, and who did it, after that member is removed', async () => {
    const subject = randomUUID();

    await query(
      `insert into activity_events (organization_id, actor_membership_id, subject_type, subject_id, type)
       values ($1, $2, 'note', $3, 'note.added')`,
      [ids.acme, await membershipId(ids.gone), subject],
    );
    await query(
      'update memberships set removed_at = now() where user_id = $1 and organization_id = $2',
      [ids.gone, ids.acme],
    );

    expect(
      await repository.list(acting('ada'), { limit: 5, subjectId: subject }),
    ).toMatchObject([{ type: 'note.added', actorUserId: ids.gone }]);
  });

  describe('paging', () => {
    it('reads no more rows than the limit', async () => {
      expect(await repository.list(acting('ada'), { limit: 3 })).toHaveLength(
        3,
      );
    });

    it('resumes exactly after any event, whatever its microsecond', async () => {
      // Some of these fall in the same millisecond, which a Date cannot tell apart.
      await insertNotes(12, { oneTransaction: false });

      const everything = await repository.list(acting('ada'), { limit: 500 });
      const expected = (
        await query<{ id: string }>(
          'select id from activity_events where organization_id = $1 order by created_at desc, id desc',
          [ids.acme],
        )
      ).map((row) => row.id);

      expect(everything.map((row) => row.id)).toEqual(expected);

      for (const [index, row] of everything.entries()) {
        const rest = await repository.list(acting('ada'), {
          limit: 500,
          after: [row.createdAtMicros, row.id],
        });

        expect(rest.map((next) => next.id)).toEqual(expected.slice(index + 1));
      }
    });

    it('orders events recorded at the same instant by id, and pages through them without repeats or gaps', async () => {
      // One transaction has one now(), so these share their time exactly.
      await insertNotes(7, { oneTransaction: true });

      const expected = (
        await query<{ id: string }>(
          'select id from activity_events where organization_id = $1 order by created_at desc, id desc',
          [ids.acme],
        )
      ).map((row) => row.id);
      const [{ count: distinctTimes }] = (await query<{ count: string }>(
        'select count(distinct created_at) from activity_events where organization_id = $1',
        [ids.acme],
      )) as [{ count: string }];

      expect(Number(distinctTimes)).toBeLessThan(expected.length);

      for (const pageSize of [1, 3, 4]) {
        const paged = (await readAll(acting('ada'), pageSize)).map(
          (row) => row.id,
        );

        expect(paged, `page size ${pageSize}`).toEqual(expected);
        expect(new Set(paged).size).toBe(paged.length);
      }
    });
  });
});
