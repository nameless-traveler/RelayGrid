import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DatabaseConnection } from '../client.js';
import { withContext } from '../context.js';
import {
  checkpointAssignees,
  checkpoints as checkpointsTable,
  memberships,
  users,
  type MembershipRole,
} from '../schema.js';
import { createTestDatabase, type TestDatabase } from '../testing.js';

import {
  createCheckpointRepository,
  noDueDateKey,
  type Checkpoint,
  type CheckpointContext,
  type CheckpointRepository,
  type NewCheckpoint,
} from './checkpoints.js';
import { createInitiativeRepository } from './initiatives.js';
import { createOrganizationRepository } from './organizations.js';
import { createWorkstreamRepository } from './workstreams.js';

describe('checkpoint repository (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let runtime: DatabaseConnection;
  let repository: CheckpointRepository;

  // Acme: ada (owner), ben (operator), cy (contributor), gone (removed).
  // Bolt: bob (owner).
  const ids = {} as Record<
    | 'ada'
    | 'ben'
    | 'cy'
    | 'gone'
    | 'bob'
    | 'acme'
    | 'bolt'
    | 'initiative'
    | 'otherInitiative'
    | 'boltInitiative'
    | 'workstream'
    | 'otherWorkstream'
    | 'boltWorkstream',
    string
  >;

  const acting = (user: 'ada' | 'ben' | 'cy' | 'gone' | 'bob') =>
    ({
      userId: ids[user],
      organizationId: user === 'bob' ? ids.bolt : ids.acme,
    }) satisfies CheckpointContext;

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
    input: NewCheckpoint,
    workstreamId = ids.workstream,
    initiativeId = ids.initiative,
  ): Promise<Checkpoint> {
    const result = await repository.create(
      acting('ada'),
      initiativeId,
      workstreamId,
      input,
    );

    if (!result.ok) {
      throw new Error(`Could not create a checkpoint: ${result.reason}`);
    }

    return result.checkpoint;
  }

  /** The rows a mutation wrote for one checkpoint, to prove a refusal wrote nothing. */
  async function writtenFor(checkpointId: string) {
    const events = await query<{ type: string; payload: unknown }>(
      "select type, payload from activity_events where subject_type = 'checkpoint' and subject_id = $1 order by created_at, id",
      [checkpointId],
    );
    const outbox = await query<{ type: string; payload: unknown }>(
      "select type, payload from outbox_events where payload->>'checkpointId' = $1 order by created_at, id",
      [checkpointId],
    );
    const assignees = await query<{ user_id: string }>(
      'select m.user_id from checkpoint_assignees a join memberships m on m.organization_id = a.organization_id and m.id = a.membership_id where a.checkpoint_id = $1 order by m.user_id',
      [checkpointId],
    );

    return { events, outbox, assignees: assignees.map((row) => row.user_id) };
  }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_cp_repo_it' });
    ({ owner, runtime } = database);
    repository = createCheckpointRepository(runtime.db);

    for (const name of ['ada', 'ben', 'cy', 'gone', 'bob'] as const) {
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
    await join(ids.acme, ids.cy, 'contributor');
    await join(ids.acme, ids.gone, 'operator');
    await query(
      'update memberships set removed_at = now() where organization_id = $1 and user_id = $2',
      [ids.acme, ids.gone],
    );

    const initiatives = createInitiativeRepository(runtime.db);
    const workstreams = createWorkstreamRepository(runtime.db);
    const initiativeOf = async (user: 'ada' | 'bob', name: string) => {
      const result = await initiatives.create(acting(user), { name });

      return result.ok ? result.initiative.id : '';
    };
    const workstreamOf = async (
      user: 'ada' | 'bob',
      initiativeId: string,
      name: string,
    ) => {
      const result = await workstreams.create(acting(user), initiativeId, {
        name,
      });

      return result.ok ? result.workstream.id : '';
    };

    ids.initiative = await initiativeOf('ada', 'Acme initiative');
    ids.otherInitiative = await initiativeOf('ada', 'Another Acme initiative');
    ids.boltInitiative = await initiativeOf('bob', 'Bolt initiative');
    ids.workstream = await workstreamOf('ada', ids.initiative, 'Docks');
    ids.otherWorkstream = await workstreamOf('ada', ids.initiative, 'Yard');
    ids.boltWorkstream = await workstreamOf(
      'bob',
      ids.boltInitiative,
      'Bolt docks',
    );
  });

  afterAll(async () => {
    await database?.drop();
  });

  describe('create', () => {
    it('stores a not started checkpoint with its assignees and records who did it', async () => {
      const checkpoint = await created({
        title: 'Berth ready',
        dueDate: '2027-03-01',
        assigneeUserIds: [ids.cy, ids.ben],
      });

      expect(checkpoint).toMatchObject({
        workstreamId: ids.workstream,
        initiativeId: ids.initiative,
        title: 'Berth ready',
        status: 'not_started',
        dueDate: '2027-03-01',
        completedAt: null,
        assigneeUserIds: [ids.ben, ids.cy].sort(),
      });
      expect(checkpoint.id).toMatch(/^[0-9a-f-]{36}$/);

      const [row] = await query<Record<string, unknown>>(
        'select organization_id, workstream_id from checkpoints where id = $1',
        [checkpoint.id],
      );

      expect(row).toEqual({
        organization_id: ids.acme,
        workstream_id: ids.workstream,
      });

      const written = await writtenFor(checkpoint.id);

      expect(written.assignees).toEqual([ids.ben, ids.cy].sort());
      expect(written.events).toEqual([
        {
          type: 'checkpoint.created',
          payload: {
            title: 'Berth ready',
            workstreamId: ids.workstream,
            initiativeId: ids.initiative,
            dueDate: '2027-03-01',
            assigneeUserIds: [ids.ben, ids.cy].sort(),
          },
        },
      ]);

      const [activity] = await query<{ actor_membership_id: string }>(
        "select actor_membership_id from activity_events where subject_type = 'checkpoint' and subject_id = $1",
        [checkpoint.id],
      );

      expect(activity!.actor_membership_id).toBe(
        await membershipId(ids.acme, ids.ada),
      );
      expect(written.outbox).toEqual([
        {
          type: 'checkpoint.created',
          payload: {
            checkpointId: checkpoint.id,
            workstreamId: ids.workstream,
            initiativeId: ids.initiative,
          },
        },
      ]);
    });

    it('makes a checkpoint with no due date and no assignee', async () => {
      const checkpoint = await created({ title: 'Plain' });

      expect(checkpoint).toMatchObject({
        dueDate: null,
        assigneeUserIds: [],
      });
    });

    it('lists an assignee once however many times the request names them', async () => {
      const checkpoint = await created({
        title: 'Twice named',
        assigneeUserIds: [ids.ben, ids.ben.toUpperCase()],
      });

      expect(checkpoint.assigneeUserIds).toEqual([ids.ben]);
    });

    it('refuses an assignee who is not an active member, and writes nothing', async () => {
      const title = 'Refused for assignee';

      for (const userId of [ids.gone, ids.bob, randomUUID()]) {
        const result = await repository.create(
          acting('ada'),
          ids.initiative,
          ids.workstream,
          { title, assigneeUserIds: [ids.ben, userId] },
        );

        expect(result).toEqual({
          ok: false,
          reason: 'invalid',
          problems: ['assignee_not_active_member'],
        });
      }

      const [stored] = await query<{ count: string }>(
        'select count(*) from checkpoints where title = $1',
        [title],
      );
      const [recorded] = await query<{ count: string }>(
        "select count(*) from activity_events where payload->>'title' = $1",
        [title],
      );

      expect({
        checkpoints: Number(stored!.count),
        events: Number(recorded!.count),
      }).toEqual({ checkpoints: 0, events: 0 });
    });

    it('does not find a workstream of another initiative or organization', async () => {
      for (const [initiativeId, workstreamId] of [
        [ids.otherInitiative, ids.workstream],
        [ids.initiative, randomUUID()],
        [ids.boltInitiative, ids.boltWorkstream],
      ] as const) {
        expect(
          await repository.create(acting('ada'), initiativeId, workstreamId, {
            title: 'Nowhere',
          }),
        ).toEqual({ ok: false, reason: 'not_found' });
      }
    });

    it('refuses a caller who stopped being an active member', async () => {
      expect(
        await repository.create(
          acting('gone'),
          ids.initiative,
          ids.workstream,
          {
            title: 'By a former member',
          },
        ),
      ).toEqual({ ok: false, reason: 'not_a_member' });
    });

    it('refuses a blank title through the database check', async () => {
      await expect(
        repository.create(acting('ada'), ids.initiative, ids.workstream, {
          title: '   ',
        }),
      ).rejects.toThrow();
    });
  });

  describe('find', () => {
    it('returns a checkpoint with its initiative and assignees, in its own organization only', async () => {
      const checkpoint = await created({
        title: 'Findable',
        assigneeUserIds: [ids.cy],
      });

      expect(await repository.find(acting('ben'), checkpoint.id)).toEqual(
        checkpoint,
      );
      expect(await repository.find(acting('bob'), checkpoint.id)).toBeNull();
      expect(await repository.find(acting('ben'), randomUUID())).toBeNull();
    });
  });

  describe('update', () => {
    it('changes title, due date, and assignees, and records the old and new values', async () => {
      const checkpoint = await created({
        title: 'Before',
        dueDate: '2027-01-01',
        assigneeUserIds: [ids.ben],
      });
      const result = await repository.update(acting('ada'), checkpoint.id, {
        title: 'After',
        dueDate: null,
        assigneeUserIds: [ids.cy, ids.ada],
      });

      expect(result).toMatchObject({
        ok: true,
        checkpoint: {
          id: checkpoint.id,
          title: 'After',
          dueDate: null,
          assigneeUserIds: [ids.ada, ids.cy].sort(),
          status: 'not_started',
        },
      });
      expect(await repository.find(acting('ada'), checkpoint.id)).toEqual(
        result.ok ? result.checkpoint : null,
      );

      const written = await writtenFor(checkpoint.id);

      expect(written.assignees).toEqual([ids.ada, ids.cy].sort());
      expect(written.events.map((event) => event.type)).toEqual([
        'checkpoint.created',
        'checkpoint.updated',
      ]);
      expect(written.events[1]!.payload).toEqual({
        changes: {
          title: { from: 'Before', to: 'After' },
          dueDate: { from: '2027-01-01', to: null },
          assigneeUserIds: {
            from: [ids.ben],
            to: [ids.ada, ids.cy].sort(),
          },
        },
      });
      expect(written.outbox[1]).toEqual({
        type: 'checkpoint.updated',
        payload: {
          checkpointId: checkpoint.id,
          workstreamId: ids.workstream,
          initiativeId: ids.initiative,
          changedFields: ['title', 'dueDate', 'assigneeUserIds'],
          activityId: expect.any(String),
        },
      });
    });

    it('moves updated_at forward and leaves created_at and the status alone', async () => {
      const checkpoint = await created({ title: 'Clock' });
      const result = await repository.update(acting('ada'), checkpoint.id, {
        title: 'Clock changed',
      });

      expect(
        result.ok && result.checkpoint.updatedAt.getTime(),
      ).toBeGreaterThan(checkpoint.updatedAt.getTime());
      expect(result.ok && result.checkpoint.createdAt).toEqual(
        checkpoint.createdAt,
      );
    });

    it('writes nothing, not even an event, when no value changes', async () => {
      const checkpoint = await created({
        title: 'Steady',
        dueDate: '2027-02-02',
        assigneeUserIds: [ids.ben, ids.cy],
      });
      const before = await writtenFor(checkpoint.id);
      const result = await repository.update(acting('ben'), checkpoint.id, {
        title: 'Steady',
        dueDate: '2027-02-02',
        assigneeUserIds: [ids.cy, ids.ben],
      });

      expect(result).toEqual({ ok: true, checkpoint });
      expect(await writtenFor(checkpoint.id)).toEqual(before);
    });

    it('changes only what the request names', async () => {
      const checkpoint = await created({
        title: 'Keep',
        dueDate: '2027-05-05',
        assigneeUserIds: [ids.ben],
      });
      const result = await repository.update(acting('ada'), checkpoint.id, {
        dueDate: '2027-06-06',
      });

      expect(result).toMatchObject({
        ok: true,
        checkpoint: {
          title: 'Keep',
          dueDate: '2027-06-06',
          assigneeUserIds: [ids.ben],
        },
      });
      expect((await writtenFor(checkpoint.id)).events[1]!.payload).toEqual({
        changes: { dueDate: { from: '2027-05-05', to: '2027-06-06' } },
      });
    });

    it('removes every assignee with an empty list', async () => {
      const checkpoint = await created({
        title: 'Unassigned',
        assigneeUserIds: [ids.ben, ids.cy],
      });
      const result = await repository.update(acting('ada'), checkpoint.id, {
        assigneeUserIds: [],
      });

      expect(result).toMatchObject({
        ok: true,
        checkpoint: { assigneeUserIds: [] },
      });
      expect((await writtenFor(checkpoint.id)).assignees).toEqual([]);
    });

    it('refuses a new assignee who is not an active member, and writes nothing', async () => {
      const checkpoint = await created({
        title: 'Guarded',
        assigneeUserIds: [ids.ben],
      });
      const before = await writtenFor(checkpoint.id);

      for (const userId of [ids.gone, ids.bob, randomUUID()]) {
        expect(
          await repository.update(acting('ada'), checkpoint.id, {
            title: 'Renamed in the same request',
            assigneeUserIds: [ids.ben, userId],
          }),
        ).toEqual({
          ok: false,
          reason: 'invalid',
          problems: ['assignee_not_active_member'],
        });
      }

      expect(await repository.find(acting('ada'), checkpoint.id)).toEqual(
        checkpoint,
      );
      expect(await writtenFor(checkpoint.id)).toEqual(before);
    });

    it('refuses a merge that would name more people than allowed, and writes nothing', async () => {
      const checkpoint = await created({
        title: 'Full house',
        assigneeUserIds: [ids.ben],
      });
      const before = await writtenFor(checkpoint.id);

      // The caller read an empty list and ticked cy; ben was added since.
      const result = await repository.update(acting('ada'), checkpoint.id, {
        assigneeUserIds: [ids.cy],
        expected: { assigneeUserIds: [] },
        maxAssignees: 1,
      });

      expect(result).toEqual({
        ok: false,
        reason: 'invalid',
        problems: ['too_many_assignees'],
      });
      expect(await writtenFor(checkpoint.id)).toEqual(before);
    });

    it('keeps an assignee who has since left unless the list drops them', async () => {
      const checkpoint = await created({
        title: 'Left later',
        assigneeUserIds: [ids.ben],
      });

      await query(
        'update memberships set removed_at = now() where organization_id = $1 and user_id = $2',
        [ids.acme, ids.ben],
      );

      try {
        const kept = await repository.update(acting('ada'), checkpoint.id, {
          title: 'Left later, renamed',
          assigneeUserIds: [ids.ben],
        });

        expect(kept).toMatchObject({
          ok: true,
          checkpoint: { assigneeUserIds: [ids.ben] },
        });

        const dropped = await repository.update(acting('ada'), checkpoint.id, {
          assigneeUserIds: [],
        });

        expect(dropped).toMatchObject({
          ok: true,
          checkpoint: { assigneeUserIds: [] },
        });
      } finally {
        await query(
          'update memberships set removed_at = null where organization_id = $1 and user_id = $2',
          [ids.acme, ids.ben],
        );
      }
    });

    it('does not find a checkpoint of another organization or a missing one', async () => {
      const checkpoint = await created({ title: 'Not yours' });

      expect(
        await repository.update(acting('bob'), checkpoint.id, {
          title: 'Mine',
        }),
      ).toEqual({ ok: false, reason: 'not_found' });
      expect(
        await repository.update(acting('ada'), randomUUID(), { title: 'x' }),
      ).toEqual({ ok: false, reason: 'not_found' });
      expect((await repository.find(acting('ada'), checkpoint.id))!.title).toBe(
        'Not yours',
      );
    });

    it('refuses a caller who stopped being an active member', async () => {
      const checkpoint = await created({ title: 'Former member edit' });

      expect(
        await repository.update(acting('gone'), checkpoint.id, { title: 'x' }),
      ).toEqual({ ok: false, reason: 'not_a_member' });
    });

    it('runs two edits one after the other, so each event records what it replaced', async () => {
      const checkpoint = await created({ title: 'Race 0' });

      await Promise.all(
        [1, 2, 3, 4].map((n) =>
          repository.update(acting('ada'), checkpoint.id, {
            title: `Race ${n}`,
          }),
        ),
      );

      const { events } = await writtenFor(checkpoint.id);
      const changes = events
        .filter((event) => event.type === 'checkpoint.updated')
        .map(
          (event) =>
            (
              event.payload as {
                changes: { title: { from: string; to: string } };
              }
            ).changes.title,
        );

      expect(changes).toHaveLength(4);

      // A chain: each edit starts from the title the one before it left.
      const from = new Set(changes.map((change) => change.from));
      const to = new Set(changes.map((change) => change.to));

      expect(from.size).toBe(4);
      expect(to.size).toBe(4);
      expect([...from].filter((title) => !to.has(title))).toEqual(['Race 0']);
    });
  });

  describe('command', () => {
    const run = (
      user: 'ada' | 'ben' | 'gone' | 'bob',
      id: string,
      command: 'start' | 'complete' | 'reopen' | 'cancel',
    ) => repository.command(acting(user), id, command);

    it('walks a checkpoint through start, complete, and reopen, with an event for each', async () => {
      const checkpoint = await created({ title: 'Walk' });
      const started = await run('ada', checkpoint.id, 'start');

      expect(started).toMatchObject({
        ok: true,
        checkpoint: { status: 'in_progress', completedAt: null },
      });

      const completed = await run('ben', checkpoint.id, 'complete');

      expect(completed).toMatchObject({
        ok: true,
        checkpoint: { status: 'completed' },
      });
      expect(completed.ok && completed.checkpoint.completedAt).toBeInstanceOf(
        Date,
      );

      const reopened = await run('ada', checkpoint.id, 'reopen');

      expect(reopened).toMatchObject({
        ok: true,
        checkpoint: { status: 'in_progress', completedAt: null },
      });
      expect(await repository.find(acting('ada'), checkpoint.id)).toEqual(
        reopened.ok ? reopened.checkpoint : null,
      );

      const { events, outbox } = await writtenFor(checkpoint.id);

      expect(events.slice(1)).toEqual([
        {
          type: 'checkpoint.started',
          payload: { from: 'not_started', to: 'in_progress' },
        },
        {
          type: 'checkpoint.completed',
          payload: { from: 'in_progress', to: 'completed' },
        },
        {
          type: 'checkpoint.reopened',
          payload: { from: 'completed', to: 'in_progress' },
        },
      ]);
      expect(outbox.slice(1)).toEqual([
        {
          type: 'checkpoint.started',
          payload: {
            checkpointId: checkpoint.id,
            workstreamId: ids.workstream,
            initiativeId: ids.initiative,
            from: 'not_started',
            to: 'in_progress',
          },
        },
        {
          type: 'checkpoint.completed',
          payload: {
            checkpointId: checkpoint.id,
            workstreamId: ids.workstream,
            initiativeId: ids.initiative,
            from: 'in_progress',
            to: 'completed',
          },
        },
        {
          type: 'checkpoint.reopened',
          payload: {
            checkpointId: checkpoint.id,
            workstreamId: ids.workstream,
            initiativeId: ids.initiative,
            from: 'completed',
            to: 'in_progress',
          },
        },
      ]);
    });

    it('completes a checkpoint that was never started', async () => {
      const checkpoint = await created({ title: 'Straight to done' });

      expect(await run('ada', checkpoint.id, 'complete')).toMatchObject({
        ok: true,
        checkpoint: { status: 'completed' },
      });
    });

    it('cancels an open checkpoint and reopens a cancelled one', async () => {
      const checkpoint = await created({ title: 'Dropped' });

      expect(await run('ada', checkpoint.id, 'cancel')).toMatchObject({
        ok: true,
        checkpoint: { status: 'cancelled', completedAt: null },
      });
      expect(await run('ada', checkpoint.id, 'reopen')).toMatchObject({
        ok: true,
        checkpoint: { status: 'in_progress', completedAt: null },
      });

      const second = await created({ title: 'Dropped after start' });

      await run('ada', second.id, 'start');
      expect(await run('ada', second.id, 'cancel')).toMatchObject({
        ok: true,
        checkpoint: { status: 'cancelled' },
      });
    });

    it('keeps the assignees and the due date through every command', async () => {
      const checkpoint = await created({
        title: 'Keeps data',
        dueDate: '2027-04-04',
        assigneeUserIds: [ids.ben, ids.cy],
      });

      for (const command of [
        'start',
        'complete',
        'reopen',
        'cancel',
      ] as const) {
        const result = await run('ada', checkpoint.id, command);

        expect(result).toMatchObject({
          ok: true,
          checkpoint: {
            dueDate: '2027-04-04',
            assigneeUserIds: [ids.ben, ids.cy].sort(),
          },
        });
      }
    });

    it('does nothing, and records nothing, when the checkpoint is already there', async () => {
      const cases = [
        ['start', 'start'],
        ['complete', 'complete'],
        ['cancel', 'cancel'],
        ['reopen', 'start'],
      ] as const;

      for (const [command, setup] of cases) {
        const checkpoint = await created({ title: `Twice ${command}` });
        const first = await run('ada', checkpoint.id, setup);

        if (command === 'reopen') {
          // `reopen` leaves an open checkpoint alone: the setup left it in progress.
          expect(first).toMatchObject({
            checkpoint: { status: 'in_progress' },
          });
        } else {
          expect(first.ok).toBe(true);
        }

        const before = await writtenFor(checkpoint.id);
        const settled = await repository.find(acting('ada'), checkpoint.id);
        const again = await run('ben', checkpoint.id, command);

        expect(again).toEqual({ ok: true, checkpoint: settled });
        expect(await writtenFor(checkpoint.id)).toEqual(before);
      }
    });

    it('leaves a not started checkpoint alone when it is reopened', async () => {
      const checkpoint = await created({ title: 'Untouched' });
      const before = await writtenFor(checkpoint.id);

      expect(await run('ada', checkpoint.id, 'reopen')).toEqual({
        ok: true,
        checkpoint,
      });
      expect(await writtenFor(checkpoint.id)).toEqual(before);
    });

    it('refuses a command that does not apply, saying what the status is, and writes nothing', async () => {
      const completed = await created({ title: 'Closed done' });
      const cancelled = await created({ title: 'Closed cancelled' });
      const progress = await created({ title: 'Mid-way' });

      await run('ada', completed.id, 'complete');
      await run('ada', cancelled.id, 'cancel');
      await run('ada', progress.id, 'start');

      const refusals = [
        [completed.id, 'start', 'completed'],
        [completed.id, 'cancel', 'completed'],
        [cancelled.id, 'start', 'cancelled'],
        [cancelled.id, 'complete', 'cancelled'],
        [progress.id, 'start', null],
      ] as const;

      for (const [id, command, status] of refusals) {
        const before = await writtenFor(id);
        const result = await run('ada', id, command);

        if (status === null) {
          // Starting a started checkpoint is the do-nothing case, not a refusal.
          expect(result.ok).toBe(true);
        } else {
          expect(result).toEqual({
            ok: false,
            reason: 'invalid_status_change',
            status,
          });
        }

        expect(await writtenFor(id)).toEqual(before);
      }
    });

    it('does not find a checkpoint of another organization or a missing one', async () => {
      const checkpoint = await created({ title: 'Command elsewhere' });

      expect(await run('bob', checkpoint.id, 'complete')).toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect(await run('ada', randomUUID(), 'complete')).toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect(
        (await repository.find(acting('ada'), checkpoint.id))!.status,
      ).toBe('not_started');
    });

    it('refuses a caller who stopped being an active member', async () => {
      const checkpoint = await created({ title: 'Command by former member' });

      expect(await run('gone', checkpoint.id, 'complete')).toEqual({
        ok: false,
        reason: 'not_a_member',
      });
    });

    it('completes once when two completions race', async () => {
      const checkpoint = await created({ title: 'Race to done' });
      const results = await Promise.all([
        run('ada', checkpoint.id, 'complete'),
        run('ben', checkpoint.id, 'complete'),
      ]);

      expect(results.every((result) => result.ok)).toBe(true);
      expect(
        (await writtenFor(checkpoint.id)).events.filter(
          (event) => event.type === 'checkpoint.completed',
        ),
      ).toHaveLength(1);
    });
  });

  describe('list', () => {
    const page = (limit: number, after?: [string, string, string]) => ({
      limit,
      after: after ?? null,
    });
    const idsOf = (listed: readonly Checkpoint[] | null) =>
      (listed ?? []).map((checkpoint) => checkpoint.id);
    let ordered: Checkpoint[];

    beforeAll(async () => {
      const make = (title: string, dueDate?: string) =>
        created(
          { title, dueDate, assigneeUserIds: [ids.cy] },
          ids.otherWorkstream,
        );
      const [undatedB, soonZ, later, soonA, undatedA] = [
        await make('B undated'),
        await make('Z soon', '2027-01-01'),
        await make('A later', '2027-02-01'),
        await make('A soon', '2027-01-01'),
        await make('A undated'),
      ];

      // Due date first (none last), then title.
      ordered = [soonA!, soonZ!, later!, undatedA!, undatedB!];
    });

    it('orders by due date with none last, then title, and shows the assignees', async () => {
      const listed = await repository.list(
        acting('ada'),
        ids.initiative,
        ids.otherWorkstream,
        page(50),
      );

      expect(listed).toEqual(ordered);
      expect(listed![0]!.assigneeUserIds).toEqual([ids.cy]);
    });

    it('breaks a tie of due date and title by id', async () => {
      const first = await created({ title: 'Same', dueDate: '2027-09-09' });
      const second = await created({ title: 'Same', dueDate: '2027-09-09' });
      const listed = await repository.list(
        acting('ada'),
        ids.initiative,
        ids.workstream,
        page(500),
      );
      const same = idsOf(listed).filter(
        (id) => id === first.id || id === second.id,
      );

      expect(same).toEqual([first.id, second.id].sort());
    });

    it.each([1, 2])(
      'pages %i at a time with a keyset across due dates, undated checkpoints, and titles',
      async (size) => {
        const seen: string[] = [];
        let after: [string, string, string] | undefined;

        for (let turn = 0; turn < 10; turn += 1) {
          const rows = await repository.list(
            acting('ada'),
            ids.initiative,
            ids.otherWorkstream,
            page(size, after),
          );

          seen.push(...idsOf(rows));

          if (rows!.length < size) {
            break;
          }

          const last = rows![size - 1]!;

          after = [last.dueDate ?? noDueDateKey, last.title, last.id];
        }

        expect(seen).toEqual(ordered.map((checkpoint) => checkpoint.id));
      },
    );

    it('resumes after a key whose due date and title tie, by id', async () => {
      const make = () =>
        created({ title: 'Tied', dueDate: '2027-10-10' }, ids.otherWorkstream);
      const [first, second, third] = [
        await make(),
        await make(),
        await make(),
      ].sort((a, b) => (a.id < b.id ? -1 : 1));
      const after = (checkpoint: Checkpoint): [string, string, string] => [
        '2027-10-10',
        'Tied',
        checkpoint.id,
      ];
      const next = async (checkpoint: Checkpoint) =>
        idsOf(
          await repository.list(
            acting('ada'),
            ids.initiative,
            ids.otherWorkstream,
            page(1, after(checkpoint)),
          ),
        );

      expect(await next(first!)).toEqual([second!.id]);
      expect(await next(second!)).toEqual([third!.id]);
    });

    it('returns an empty list for a workstream with no checkpoints, and null for one that is not there', async () => {
      const empty = await createWorkstreamRepository(runtime.db).create(
        acting('ada'),
        ids.initiative,
        { name: 'Empty' },
      );

      expect(
        await repository.list(
          acting('ada'),
          ids.initiative,
          empty.ok ? empty.workstream.id : '',
          page(10),
        ),
      ).toEqual([]);

      for (const [context, initiativeId, workstreamId] of [
        [acting('ada'), ids.otherInitiative, ids.otherWorkstream],
        [acting('ada'), ids.initiative, randomUUID()],
        [acting('bob'), ids.initiative, ids.otherWorkstream],
        [acting('ada'), ids.boltInitiative, ids.boltWorkstream],
      ] as const) {
        expect(
          await repository.list(context, initiativeId, workstreamId, page(10)),
        ).toBeNull();
      }
    });

    it('lists only the checkpoints of the workstream asked for', async () => {
      const listed = await repository.list(
        acting('ada'),
        ids.initiative,
        ids.otherWorkstream,
        page(500),
      );

      expect(
        (listed ?? []).every(
          (checkpoint) => checkpoint.workstreamId === ids.otherWorkstream,
        ),
      ).toBe(true);
    });
  });

  describe('row-level security', () => {
    it('hides checkpoints and assignees from a context of another organization', async () => {
      const checkpoint = await created({
        title: 'Acme only',
        assigneeUserIds: [ids.cy],
      });
      const seen = await withContext(
        runtime.db,
        { organizationId: ids.bolt },
        async (tx) => ({
          checkpoints: await tx.select().from(checkpointsTable),
          assignees: await tx.select().from(checkpointAssignees),
        }),
      );

      expect(seen).toEqual({ checkpoints: [], assignees: [] });
      expect(
        await repository.find(acting('ada'), checkpoint.id),
      ).not.toBeNull();
    });
  });
});
