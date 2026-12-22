import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DatabaseConnection } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import {
  checkpoints,
  dependencyEdges,
  memberships,
  users,
  type MembershipRole,
} from '../schema.js';
import { createTestDatabase, type TestDatabase } from '../testing.js';

import {
  createDependencyRepository,
  lockDependencyGraph,
  type AddDependencyResult,
  type CheckpointDependency,
  type DependencyRepository,
} from './dependencies.js';
import { createInitiativeRepository } from './initiatives.js';
import { createOrganizationRepository } from './organizations.js';
import { createWorkstreamRepository } from './workstreams.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('dependency repository (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let runtime: DatabaseConnection;
  let repository: DependencyRepository;

  // Acme: ada (owner), gone (removed). Bolt: bob (owner). Acme has two
  // initiatives with a workstream each; Bolt has one.
  const ids = {} as Record<
    | 'ada'
    | 'gone'
    | 'bob'
    | 'acme'
    | 'bolt'
    | 'acmeWorkstream'
    | 'otherAcmeWorkstream'
    | 'boltWorkstream',
    string
  >;

  const acting = (user: 'ada' | 'gone' | 'bob') =>
    ({
      userId: ids[user],
      organizationId: user === 'bob' ? ids.bolt : ids.acme,
    }) as const;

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

  async function checkpointIn(
    organizationId: string,
    workstreamId: string,
    title: string,
  ): Promise<string> {
    const [row] = await withContext(runtime.db, { organizationId }, (tx) =>
      tx
        .insert(checkpoints)
        .values({ organizationId, workstreamId, title })
        .returning({ id: checkpoints.id }),
    );

    return row!.id;
  }

  /** `count` checkpoints in Acme's first workstream, named after their order. */
  async function fresh(count: number): Promise<string[]> {
    return Promise.all(
      Array.from({ length: count }, (_, i) =>
        checkpointIn(ids.acme, ids.acmeWorkstream, `C${i}`),
      ),
    );
  }

  const add = (
    from: string,
    to: string,
    user: 'ada' | 'gone' | 'bob' = 'ada',
  ) =>
    repository.add(acting(user), {
      fromCheckpointId: from,
      toCheckpointId: to,
    });

  async function added(from: string, to: string) {
    const result = await add(from, to);

    if (!result.ok) {
      throw new Error(`Could not add a dependency: ${result.reason}`);
    }

    return result.dependency;
  }

  /** What is stored, to prove that a refusal wrote nothing at all. */
  async function written() {
    const [edges] = await query<{ count: string }>(
      'select count(*) from dependency_edges',
    );
    const [activity] = await query<{ count: string }>(
      "select count(*) from activity_events where type = 'dependency.added'",
    );
    const [outbox] = await query<{ count: string }>(
      "select count(*) from outbox_events where type = 'dependency.added'",
    );

    return [edges!.count, activity!.count, outbox!.count];
  }

  const problemsOf = (result: AddDependencyResult) =>
    result.ok || result.reason !== 'invalid' ? [] : result.problems;

  /** Whether the stored edges of an organization have no cycle (Kahn's way). */
  async function storedGraphIsAcyclic(organizationId: string) {
    const rows = await query<{ from: string; to: string }>(
      'select from_checkpoint_id as "from", to_checkpoint_id as "to" from dependency_edges where organization_id = $1',
      [organizationId],
    );
    const blockers = new Map<string, number>();
    const blocks = new Map<string, string[]>();

    for (const { from, to } of rows) {
      blockers.set(to, (blockers.get(to) ?? 0) + 1);
      blockers.set(from, blockers.get(from) ?? 0);
      blocks.set(from, [...(blocks.get(from) ?? []), to]);
    }

    const ready = [...blockers].filter(([, n]) => n === 0).map(([id]) => id);
    let removed = 0;

    for (let id = ready.pop(); id !== undefined; id = ready.pop()) {
      removed += 1;

      for (const next of blocks.get(id) ?? []) {
        blockers.set(next, blockers.get(next)! - 1);

        if (blockers.get(next) === 0) {
          ready.push(next);
        }
      }
    }

    return removed === blockers.size;
  }

  /**
   * Holds the organization's dependency lock in another transaction, which
   * stays open until `release()`. `work` runs inside it once it has the lock.
   */
  function holdLock(
    organizationId: string,
    work: (tx: Transaction) => Promise<unknown> = async () => undefined,
  ) {
    let release!: () => void;
    let acquired!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const locked = new Promise<void>((resolve) => (acquired = resolve));
    const done = withContext(
      runtime.db,
      { userId: ids.ada, organizationId },
      async (tx) => {
        await lockDependencyGraph(tx, organizationId);
        await work(tx);
        acquired();
        await released;
      },
    );

    return {
      release,
      done,
      /** Resolves once the lock is held (or rejects if taking it failed). */
      held: Promise.race([locked, done]),
    };
  }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_dep_repo_it' });
    ({ owner, runtime } = database);
    repository = createDependencyRepository(runtime.db);

    for (const name of ['ada', 'gone', 'bob'] as const) {
      ids[name] = await createUser(name);
    }

    const organizations = createOrganizationRepository(runtime.db);
    const [acme, bolt] = await Promise.all([
      organizations.create(ids.ada, { name: 'Acme', slug: 'acme' }),
      organizations.create(ids.bob, { name: 'Bolt', slug: 'bolt' }),
    ]);

    ids.acme = acme.ok ? acme.organization.id : '';
    ids.bolt = bolt.ok ? bolt.organization.id : '';
    await withContext(runtime.db, { organizationId: ids.acme }, (tx) =>
      tx.insert(memberships).values({
        organizationId: ids.acme,
        userId: ids.gone,
        role: 'operator' satisfies MembershipRole,
      }),
    );
    await query(
      'update memberships set removed_at = now() where organization_id = $1 and user_id = $2',
      [ids.acme, ids.gone],
    );

    const initiatives = createInitiativeRepository(runtime.db);
    const workstreams = createWorkstreamRepository(runtime.db);
    const workstreamOf = async (
      user: 'ada' | 'bob',
      initiative: string,
      name: string,
    ) => {
      const made = await initiatives.create(acting(user), { name: initiative });
      const initiativeId = made.ok ? made.initiative.id : '';
      const result = await workstreams.create(acting(user), initiativeId, {
        name,
      });

      return result.ok ? result.workstream.id : '';
    };

    ids.acmeWorkstream = await workstreamOf('ada', 'Acme launch', 'Docks');
    ids.otherAcmeWorkstream = await workstreamOf('ada', 'Acme yard', 'Yard');
    ids.boltWorkstream = await workstreamOf('bob', 'Bolt launch', 'Docks');
  });

  afterAll(async () => {
    await database?.drop();
  });

  describe('add', () => {
    it('stores the edge, the activity event of the caller, and the outbox event together', async () => {
      const [from, to] = await fresh(2);
      const dependency = await added(from!, to!);

      expect(dependency).toMatchObject({
        fromCheckpointId: from,
        toCheckpointId: to,
      });
      expect(dependency.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(dependency.createdAt).toBeInstanceOf(Date);

      const [edge] = await query<Record<string, unknown>>(
        'select organization_id, from_checkpoint_id, to_checkpoint_id from dependency_edges where id = $1',
        [dependency.id],
      );
      const [activity] = await query<Record<string, unknown>>(
        `select e.type, e.subject_type, e.payload, m.user_id as actor_user_id
           from activity_events e
           join memberships m on m.id = e.actor_membership_id
          where e.subject_id = $1`,
        [dependency.id],
      );
      const [outbox] = await query<Record<string, unknown>>(
        "select type, organization_id, actor_user_id, payload from outbox_events where payload->>'dependencyId' = $1",
        [dependency.id],
      );

      expect(edge).toEqual({
        organization_id: ids.acme,
        from_checkpoint_id: from,
        to_checkpoint_id: to,
      });
      expect(activity).toEqual({
        type: 'dependency.added',
        subject_type: 'dependency',
        payload: {
          fromCheckpointId: from,
          toCheckpointId: to,
          fromTitle: 'C0',
          toTitle: 'C1',
        },
        actor_user_id: ids.ada,
      });
      expect(outbox).toEqual({
        type: 'dependency.added',
        organization_id: ids.acme,
        actor_user_id: ids.ada,
        payload: {
          dependencyId: dependency.id,
          fromCheckpointId: from,
          toCheckpointId: to,
        },
      });
    });

    it('allows checkpoints of different workstreams and initiatives of one organization', async () => {
      const here = await checkpointIn(ids.acme, ids.acmeWorkstream, 'Here');
      const there = await checkpointIn(
        ids.acme,
        ids.otherAcmeWorkstream,
        'There',
      );

      await expect(add(here, there)).resolves.toMatchObject({ ok: true });
    });

    it('accepts one checkpoint blocking several, several blocking one, and a diamond', async () => {
      const [a, b, c, d] = await fresh(4);

      for (const [from, to] of [
        [a, b],
        [a, c],
        [b, d],
        [c, d],
      ] as const) {
        await expect(add(from!, to!)).resolves.toMatchObject({ ok: true });
      }
    });
  });

  describe('what it refuses, and writes nothing for', () => {
    it('refuses a checkpoint that blocks itself', async () => {
      const [a] = await fresh(1);
      const before = await written();

      const result = await add(a!, a!);

      expect(problemsOf(result)).toEqual(['self_dependency']);
      expect(await written()).toEqual(before);
    });

    it('refuses an edge that already exists', async () => {
      const [a, b] = await fresh(2);
      await added(a!, b!);
      const before = await written();

      expect(problemsOf(await add(a!, b!))).toEqual(['duplicate_dependency']);
      expect(await written()).toEqual(before);
    });

    it('refuses the reverse of an edge, a cycle of three, and a long one', async () => {
      const [a, b, c] = await fresh(3);
      await added(a!, b!);
      await added(b!, c!);
      const before = await written();

      expect(problemsOf(await add(b!, a!))).toEqual(['would_create_cycle']);
      expect(problemsOf(await add(c!, a!))).toEqual(['would_create_cycle']);

      const chain = await fresh(40);

      for (let i = 0; i + 1 < chain.length; i += 1) {
        await added(chain[i]!, chain[i + 1]!);
      }

      expect(problemsOf(await add(chain.at(-1)!, chain[0]!))).toEqual([
        'would_create_cycle',
      ]);
      await expect(add(chain[0]!, chain.at(-1)!)).resolves.toMatchObject({
        ok: true,
      });
      expect((await written())[0]).not.toEqual(before[0]);
      expect(await storedGraphIsAcyclic(ids.acme)).toBe(true);
    });

    it('does not mistake edges elsewhere in the organization for a cycle', async () => {
      const [a, b, c, d] = await fresh(4);
      await added(a!, b!);
      await added(c!, d!);

      await expect(add(b!, c!)).resolves.toMatchObject({ ok: true });
      expect(problemsOf(await add(d!, a!))).toEqual(['would_create_cycle']);
    });

    it('answers not_found for a checkpoint that does not exist, at either end, and writes nothing', async () => {
      const [a] = await fresh(1);
      const before = await written();

      await expect(add(a!, randomUUID())).resolves.toEqual({
        ok: false,
        reason: 'not_found',
      });
      await expect(add(randomUUID(), a!)).resolves.toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect(await written()).toEqual(before);
    });

    it("answers not_found for another organization's checkpoint, at either end, and for a pair across organizations", async () => {
      const [mine] = await fresh(1);
      const theirs = await checkpointIn(ids.bolt, ids.boltWorkstream, 'Theirs');
      const theirOther = await checkpointIn(
        ids.bolt,
        ids.boltWorkstream,
        'Theirs too',
      );
      const before = await written();

      await expect(add(mine!, theirs)).resolves.toEqual({
        ok: false,
        reason: 'not_found',
      });
      await expect(add(theirs, mine!)).resolves.toEqual({
        ok: false,
        reason: 'not_found',
      });
      // Even two checkpoints of the other organization, asked as Acme's member.
      await expect(add(theirs, theirOther)).resolves.toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect(await written()).toEqual(before);
    });

    it('answers not_a_member for a removed member and for a user of another organization', async () => {
      const [a, b] = await fresh(2);
      const before = await written();

      await expect(add(a!, b!, 'gone')).resolves.toEqual({
        ok: false,
        reason: 'not_a_member',
      });
      await expect(
        repository.add(
          { userId: ids.bob, organizationId: ids.acme },
          { fromCheckpointId: a!, toCheckpointId: b! },
        ),
      ).resolves.toEqual({ ok: false, reason: 'not_a_member' });
      expect(await written()).toEqual(before);
    });
  });

  describe('remove', () => {
    const events = (id: string) =>
      query<{ type: string; payload: unknown }>(
        'select type, payload from activity_events where subject_id = $1 order by created_at',
        [id],
      );

    it('deletes the edge once, with the activity and outbox events', async () => {
      const [a, b] = await fresh(2);
      const edge = await added(a!, b!);

      // Two at once: one deletes and records, the other finds nothing.
      const results = await Promise.all([
        repository.remove(acting('ada'), edge.id),
        repository.remove(acting('ada'), edge.id),
      ]);

      expect(results.map((result) => result.ok).sort()).toEqual([false, true]);
      expect((await events(edge.id)).map((event) => event.type)).toEqual([
        'dependency.added',
        'dependency.removed',
      ]);
      expect((await events(edge.id))[1]!.payload).toEqual({
        fromCheckpointId: a,
        toCheckpointId: b,
        fromTitle: 'C0',
        toTitle: 'C1',
      });
      expect(
        await query(
          "select 1 from outbox_events where type = 'dependency.removed' and payload->>'dependencyId' = $1",
          [edge.id],
        ),
      ).toHaveLength(1);
      // The reverse edge is no longer a cycle.
      expect((await add(b!, a!)).ok).toBe(true);
    });

    it("leaves another organization's edge alone, and refuses a removed member", async () => {
      const [a, b] = await fresh(2);
      const edge = await added(a!, b!);

      expect(await repository.remove(acting('bob'), edge.id)).toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect(await repository.remove(acting('gone'), edge.id)).toEqual({
        ok: false,
        reason: 'not_a_member',
      });
      expect(await events(edge.id)).toHaveLength(1);
      expect(
        await query('select 1 from dependency_edges where id = $1', [edge.id]),
      ).toHaveLength(1);
    });
  });

  describe('list', () => {
    const list = (
      id: string,
      page: Parameters<DependencyRepository['list']>[2] = { limit: 50 },
      user: 'ada' | 'bob' = 'ada',
    ) => repository.list(acting(user), id, page);

    it('lists blockers first, then by title, naming where each one is', async () => {
      const [here] = await fresh(1);
      const blocker = await checkpointIn(
        ids.acme,
        ids.otherAcmeWorkstream,
        'Zebra',
      );
      const second = await checkpointIn(ids.acme, ids.acmeWorkstream, 'Bravo');
      const first = await checkpointIn(ids.acme, ids.acmeWorkstream, 'Alpha');
      const unrelated = await checkpointIn(
        ids.acme,
        ids.acmeWorkstream,
        'Unrelated',
      );

      await added(here!, second);
      await added(here!, first);
      await added(blocker, here!);
      await added(first, unrelated);

      const all = await list(here!);

      expect(all!.map((row) => [row.direction, row.checkpoint.title])).toEqual([
        ['blocked_by', 'Zebra'],
        ['blocks', 'Alpha'],
        ['blocks', 'Bravo'],
      ]);
      expect(all![0]!.checkpoint).toMatchObject({
        id: blocker,
        status: 'not_started',
        workstreamId: ids.otherAcmeWorkstream,
        workstreamName: 'Yard',
        initiativeName: 'Acme yard',
      });

      // One at a time, the pages add up to the whole list.
      const paged = [];
      let after: Parameters<DependencyRepository['list']>[2]['after'] = null;

      for (let i = 0; i < 4; i += 1) {
        const [row]: CheckpointDependency[] = [
          ...(await list(here!, { limit: 1, after }))!,
        ];

        if (!row) {
          break;
        }

        paged.push(row);
        after = [row.direction, row.checkpoint.title, row.id];
      }

      expect(paged).toEqual(all);
    });

    it('takes an id in capitals as the same checkpoint', async () => {
      const [a, b] = await fresh(2);

      await added(a!.toUpperCase(), b!.toUpperCase());

      expect((await list(b!.toUpperCase()))![0]!.direction).toBe('blocked_by');
      expect((await add(a!, a!.toUpperCase())).ok).toBe(false);
      expect(problemsOf(await add(a!, a!.toUpperCase()))).toEqual([
        'self_dependency',
      ]);
    });

    it("answers null for another organization's checkpoint and an unknown one", async () => {
      const [a] = await fresh(1);

      expect(await list(a!, { limit: 5 }, 'bob')).toBeNull();
      expect(await list(randomUUID())).toBeNull();
      expect(await list(a!)).toEqual([]);
    });
  });

  describe('edges added at the same moment', () => {
    it('lets exactly one of A blocks B and B blocks A through, every time', async () => {
      for (let round = 0; round < 8; round += 1) {
        const [a, b] = await fresh(2);
        const results = await Promise.all([add(a!, b!), add(b!, a!)]);

        expect(results.filter((result) => result.ok)).toHaveLength(1);
        expect(results.flatMap((result) => problemsOf(result))).toEqual([
          'would_create_cycle',
        ]);
      }

      expect(await storedGraphIsAcyclic(ids.acme)).toBe(true);
    });

    it('lets all but one edge of a ring through, however many are added at once', async () => {
      for (const size of [3, 8]) {
        const nodes = await fresh(size);
        const results = await Promise.all(
          nodes.map((from, i) => add(from, nodes[(i + 1) % size]!)),
        );

        expect(results.filter((result) => result.ok)).toHaveLength(size - 1);
        expect(results.flatMap((result) => problemsOf(result))).toEqual([
          'would_create_cycle',
        ]);
        expect(await storedGraphIsAcyclic(ids.acme)).toBe(true);
      }
    });

    it('waits for a transaction that holds the dependency lock of the organization', async () => {
      const [a, b] = await fresh(2);
      const holder = holdLock(ids.acme);
      await holder.held;

      let finished = false;
      const pending = add(a!, b!).then((result) => {
        finished = true;

        return result;
      });

      await sleep(400);
      expect(finished).toBe(false);

      holder.release();
      await holder.done;

      await expect(pending).resolves.toMatchObject({ ok: true });
    });

    it(
      'does not wait for the lock of another organization',
      { timeout: 8000 },
      async () => {
        const mine = await checkpointIn(ids.bolt, ids.boltWorkstream, 'M1');
        const other = await checkpointIn(ids.bolt, ids.boltWorkstream, 'M2');
        const holder = holdLock(ids.acme);
        await holder.held;

        try {
          await expect(add(mine, other, 'bob')).resolves.toMatchObject({
            ok: true,
          });
        } finally {
          holder.release();
          await holder.done;
        }
      },
    );

    it('reads the edges only after it has the lock, so it sees what the holder committed', async () => {
      const [a, b] = await fresh(2);
      // The holder commits "b blocks a" while the call below is waiting.
      const holder = holdLock(ids.acme, (tx) =>
        tx.insert(dependencyEdges).values({
          organizationId: ids.acme,
          fromCheckpointId: b!,
          toCheckpointId: a!,
        }),
      );
      await holder.held;

      const pending = add(a!, b!);

      await sleep(400);
      holder.release();
      await holder.done;

      expect(problemsOf(await pending)).toEqual(['would_create_cycle']);
    });
  });
});
