import {
  createDecisionRepository,
  createMemberRepository,
  createReadinessCheckRepository,
  type Database,
} from '@relaygrid/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from './testing/tenant-harness.js';

// Acme: ada (owner) is editing; oli (operator) saves in between.
describe('two people editing one record', () => {
  let world: TenantWorld;

  beforeEach(async () => {
    world = await createTenantWorld();
  });

  afterEach(async () => {
    await world?.close();
  });

  const org = '/v1/orgs/acme';
  const id = (name: string) => world.user(name).id;

  const get = (as: string, url: string) =>
    world.request(as, { url: `${org}${url}` });
  const post = (as: string, url: string, payload: object = {}) =>
    world.request(as, {
      method: 'POST',
      url: `${org}${url}`,
      payload: payload as Record<string, unknown>,
    });
  const patch = (as: string, url: string, payload: object) =>
    world.request(as, {
      method: 'PATCH',
      url: `${org}${url}`,
      payload: payload as Record<string, unknown>,
    });
  const remove = (as: string, url: string) =>
    world.request(as, { method: 'DELETE', url: `${org}${url}` });

  type Fields = Record<string, unknown>;

  async function made(key: string, url: string, payload: object) {
    const response = await post('ada', url, payload);

    expect(response.statusCode, response.body).toBe(201);

    return (response.json() as Record<string, Fields & { id: string }>)[key]!;
  }

  const stored = async (key: string, url: string) =>
    ((await get('ada', url)).json() as Record<string, Fields>)[key]!;

  /** Who made the latest recorded change to the record. */
  const lastActor = async (subjectId: string) =>
    (
      await world.database.owner.pool.query<{ user_id: string }>(
        `select m.user_id from activity_events a
         join memberships m on m.id = a.actor_membership_id
         where a.subject_id = $1 order by a.created_at desc limit 1`,
        [subjectId],
      )
    ).rows[0]!.user_id;

  async function initiative() {
    return made('initiative', '/initiatives', { name: 'Cutover' });
  }

  async function workstream() {
    const parent = await initiative();

    return {
      parent: parent.id,
      ...(await made('workstream', `/initiatives/${parent.id}/workstreams`, {
        name: 'Sound',
      })),
    };
  }

  async function checkpoint(payload: object = {}) {
    const stream = await workstream();

    return made(
      'checkpoint',
      `/initiatives/${stream.parent}/workstreams/${stream.id}/checkpoints`,
      { title: 'Rigging', ...payload },
    );
  }

  const records = {
    initiative: async () => {
      const { id: one } = await initiative();

      return {
        key: 'initiative',
        url: `/initiatives/${one}`,
        id: one,
        field: 'name',
        other: { dueDate: '2027-03-01' },
      };
    },
    workstream: async () => {
      const made = await workstream();

      return {
        key: 'workstream',
        url: `/initiatives/${made.parent}/workstreams/${made.id}`,
        id: made.id,
        field: 'name',
        other: { ownerUserId: id('con') },
      };
    },
    checkpoint: async () => {
      const { id: one } = await checkpoint();

      return {
        key: 'checkpoint',
        url: `/checkpoints/${one}`,
        id: one,
        field: 'title',
        other: { dueDate: '2027-03-01' },
      };
    },
    'readiness check': async () => {
      const point = await checkpoint();
      const { id: one } = await made(
        'readinessCheck',
        `/checkpoints/${point.id}/readiness-checks`,
        { title: 'Cables' },
      );

      return {
        key: 'readinessCheck',
        url: `/readiness-checks/${one}`,
        id: one,
        field: 'title',
        other: { ownerUserId: id('con') },
      };
    },
    decision: async () => {
      const parent = await initiative();
      const { id: one } = await made(
        'decision',
        `/initiatives/${parent.id}/decisions`,
        { title: 'Which mixer' },
      );

      return {
        key: 'decision',
        url: `/decisions/${one}`,
        id: one,
        field: 'title',
        other: { dueDate: '2027-03-01' },
      };
    },
  };

  describe.each(Object.keys(records) as (keyof typeof records)[])(
    'a %s',
    (kind) => {
      it('refuses a change to a field someone else has changed, and writes nothing', async () => {
        const record = await records[kind]();
        const read = (await stored(record.key, record.url))[record.field];
        await patch('oli', record.url, { [record.field]: 'Theirs' });

        const response = await patch('ada', record.url, {
          [record.field]: 'Mine',
          ...record.other,
          expected: { [record.field]: read },
        });

        expect(response.statusCode, response.body).toBe(409);
        expect(response.json()).toMatchObject({
          error: {
            code: 'changed_elsewhere',
            fields: [{ path: record.field, code: 'changed_elsewhere' }],
          },
        });
        const now = await stored(record.key, record.url);
        expect(now[record.field]).toBe('Theirs');
        // The rest of the refused request is not written either.
        for (const [name, value] of Object.entries(record.other)) {
          expect(now[name]).not.toBe(value);
        }
        expect(await lastActor(record.id)).toBe(id('oli'));

        // "Save mine": the same change, now from what is there.
        const again = await patch('ada', record.url, {
          [record.field]: 'Mine',
          expected: { [record.field]: 'Theirs' },
        });

        expect(again.statusCode, again.body).toBe(200);
        expect((await stored(record.key, record.url))[record.field]).toBe(
          'Mine',
        );
        expect(await lastActor(record.id)).toBe(id('ada'));
      });

      it('keeps both changes to different fields, and the same change made twice', async () => {
        const record = await records[kind]();
        const read = await stored(record.key, record.url);
        await patch('oli', record.url, { [record.field]: 'Theirs' });

        const [name, value] = Object.entries(record.other)[0]!;
        const different = await patch('ada', record.url, {
          [name]: value,
          expected: { [name]: read[name] },
        });
        const same = await patch('ada', record.url, {
          [record.field]: 'Theirs',
          expected: { [record.field]: read[record.field] },
        });

        expect(different.statusCode, different.body).toBe(200);
        expect(same.statusCode, same.body).toBe(200);
        expect(await stored(record.key, record.url)).toMatchObject({
          [record.field]: 'Theirs',
          [name]: value,
        });
      });

      it('lets exactly one of two saves made at once through', async () => {
        const record = await records[kind]();
        const read = (await stored(record.key, record.url))[record.field];
        const save = (as: string) =>
          patch(as, record.url, {
            [record.field]: as,
            expected: { [record.field]: read },
          });

        const answers = await Promise.all([save('ada'), save('oli')]);

        expect(answers.map((each) => each.statusCode).sort()).toEqual([
          200, 409,
        ]);
      });

      it('writes whatever is there for a caller who does not say what they read', async () => {
        const record = await records[kind]();
        await patch('oli', record.url, { [record.field]: 'Theirs' });

        const response = await patch('ada', record.url, {
          [record.field]: 'Mine',
        });

        expect(response.statusCode, response.body).toBe(200);
      });
    },
  );

  const owned = {
    initiative: 'initiatives',
    workstream: 'workstreams',
    'readiness check': 'readiness_checks',
    decision: 'decision_records',
  } as const;

  /** Sends both while the row is held, so that each waits for it in turn. */
  async function overlapping<Answer>(
    table: string,
    rowId: string,
    first: () => Promise<Answer>,
    second: () => Promise<Answer>,
  ) {
    const holder = await world.database.owner.pool.connect();
    const waiting = (count: number) =>
      vi.waitFor(async () => {
        const { rows } = await world.database.owner.pool.query(
          `select 1 from pg_stat_activity
           where datname = $1 and wait_event_type = 'Lock'`,
          [world.database.name],
        );
        expect(rows).toHaveLength(count);
      });

    try {
      await holder.query('begin');
      await holder.query(`select 1 from ${table} where id = $1 for update`, [
        rowId,
      ]);
      const one = first();
      await waiting(1);
      const two = second();
      await waiting(2);
      await holder.query('commit');

      return await Promise.all([one, two]);
    } finally {
      holder.release();
    }
  }

  // The owner's name is joined in, which a save that had to wait for the row
  // once read as "no owner".
  describe.each(Object.keys(owned) as (keyof typeof owned)[])(
    'the owner of a %s, saved twice at once',
    (kind) => {
      async function race(start: string | null, ...owners: (string | null)[]) {
        const record = await records[kind]();

        if (start !== null) {
          await patch('ada', record.url, { ownerUserId: start });
        }

        const [first, second] = owners.map(
          (ownerUserId, turn) => () =>
            patch(turn === 0 ? 'oli' : 'ada', record.url, {
              ownerUserId,
              expected: { ownerUserId: start },
            }),
        );
        const answers = await overlapping(
          owned[kind],
          record.id,
          first!,
          second!,
        );

        return {
          codes: answers.map((each) => each.statusCode),
          owner: (await stored(record.key, record.url))['ownerUserId'],
        };
      }

      it('lets only one of two new owners through', async () => {
        expect(await race(null, id('con'), id('vic'))).toEqual({
          codes: [200, 409],
          owner: id('con'),
        });
      });

      it('does not answer that an owner was cleared while one stays', async () => {
        expect(await race(id('con'), id('vic'), null)).toEqual({
          codes: [200, 409],
          owner: id('vic'),
        });
      });
    },
  );

  /** A database whose transaction begins, then waits until it is let go. */
  function late() {
    const { db } = world.database.runtime;
    let begun!: () => void;
    let letGo!: () => void;
    const started = new Promise<void>((resolve) => (begun = resolve));
    const gate = new Promise<void>((resolve) => (letGo = resolve));
    const transaction: Database['transaction'] = (work, config) =>
      db.transaction(async (tx) => {
        begun();
        await gate;

        return work(tx);
      }, config);

    return { db: { transaction } as Database, started, letGo };
  }

  describe.each([
    ['readiness check', createReadinessCheckRepository],
    ['decision', createDecisionRepository],
  ] as const)('a %s changed by transactions that overlap', (kind, create) => {
    const context = (name: string) => ({
      userId: id(name),
      organizationId: world.acme.id,
    });

    /** Starts a write by `oli` that lands only after `meanwhile`. */
    async function landingAfter<Result>(
      write: (db: Database) => Promise<Result>,
      meanwhile: () => Promise<void>,
    ) {
      const held = late();
      const result = write(held.db);
      await held.started;
      await meanwhile();
      held.letGo();

      return result;
    }

    async function opened() {
      const record = await records[kind]();
      const updatedAt = async () =>
        (await stored(record.key, record.url))['updatedAt'] as string;

      return {
        ...record,
        updatedAt,
        rename: async (as: string, title: string) =>
          expect((await patch(as, record.url, { title })).statusCode).toBe(200),
        delete: async (seen: string) =>
          (await remove('ada', `${record.url}?unchangedSince=${seen}`))
            .statusCode,
      };
    }

    it('is warned about a change that began before the page was read', async () => {
      const record = await opened();
      let seen = '';

      await landingAfter(
        (db) => create(db).update(context('oli'), record.id, { title: 'Late' }),
        async () => {
          await record.rename('ada', 'Mine');
          seen = await record.updatedAt();
        },
      );

      expect(await record.delete(seen)).toBe(409);
    });

    it('can still be deleted after a change that began first was written last', async () => {
      const record = await opened();

      await landingAfter(
        (db) => create(db).update(context('oli'), record.id, { title: 'Late' }),
        () => record.rename('dual', 'Early'),
      );

      expect(await record.delete(await record.updatedAt())).toBe(204);
    });

    it('lists a delete after the change it waited for', async () => {
      const record = await opened();

      await landingAfter(
        (db) => create(db).remove(context('oli'), record.id),
        () => record.rename('dual', 'Early'),
      );

      const { rows } = await world.database.owner.pool.query<{ type: string }>(
        `select type from activity_events where subject_id = $1
         order by created_at`,
        [record.id],
      );
      expect(rows.map((row) => row.type.split('.')[1])).toEqual([
        'created',
        'updated',
        'deleted',
      ]);
    });

    it('is warned when a member’s removal, begun first, took their name off it', async () => {
      const record = await opened();
      await patch('ada', record.url, { ownerUserId: id('con') });
      let seen = '';

      await landingAfter(
        (db) => createMemberRepository(db).remove(context('oli'), id('con')),
        async () => {
          await record.rename('ada', 'Mine');
          seen = await record.updatedAt();
        },
      );

      expect((await stored(record.key, record.url))['ownerUserId']).toBeNull();
      expect(await record.delete(seen)).toBe(409);
    });

    it('is warned about a change made while the clock stood behind the last one', async () => {
      const record = await opened();
      const table = owned[kind];
      // Only the owner role can take the trigger off to write a time itself.
      await world.database.owner.pool.query(
        `alter table ${table} disable trigger ${table}_change_time`,
      );
      await world.database.owner.pool.query(
        `update ${table} set updated_at = now() + interval '1 hour'
         where id = $1`,
        [record.id],
      );
      await world.database.owner.pool.query(
        `alter table ${table} enable trigger ${table}_change_time`,
      );
      const seen = await record.updatedAt();

      await record.rename('oli', 'Theirs');

      expect(await record.delete(seen)).toBe(409);
    });
  });

  describe.each([
    ['readiness check', 'readiness_check', 'checkpoint_id'],
    ['decision', 'decision', 'initiative_id'],
  ] as const)(
    'the times of a %s, written as the runtime role',
    (kind, subject, parent) => {
      const table = owned[kind];
      const far = '2999-01-01T00:00:00Z';

      /** One transaction of `relaygrid_app` in ada’s context, as the API’s is. */
      async function asRuntime(sql: string[], values: unknown[][]) {
        const client = await world.database.runtime.pool.connect();

        try {
          await client.query('begin');
          await client.query(
            `select set_config('app.user_id', $1, true),
               set_config('app.organization_id', $2, true)`,
            [id('ada'), world.acme.id],
          );
          let last: Date | undefined;

          for (const [index, statement] of sql.entries()) {
            const { rows } = await client.query<{ at: Date }>(
              statement,
              values[index],
            );
            last = rows[0]?.at ?? last;
          }

          await client.query('commit');

          return last!;
        } finally {
          client.release();
        }
      }

      const history = `insert into activity_events
          (organization_id, actor_membership_id, subject_type, subject_id, type)
        select organization_id, id, '${subject}', $1, '${subject}.updated'
        from memberships where organization_id = $2 and user_id = $3
        returning created_at as at`;
      const named = (recordId: string) => [recordId, world.acme.id, id('ada')];
      const expectNow = (time: Date) =>
        expect(Math.abs(time.getTime() - Date.now())).toBeLessThan(60_000);

      it('are the database’s, whatever is written', async () => {
        const record = await records[kind]();

        expectNow(
          await asRuntime(
            [
              `update ${table} set updated_at = $2 where id = $1
              returning updated_at as at`,
            ],
            [[record.id, far]],
          ),
        );
        expectNow(
          await asRuntime(
            [
              `insert into ${table}
                (organization_id, ${parent}, title, updated_at)
              select organization_id, ${parent}, 'Another', $2
              from ${table} where id = $1
              returning updated_at as at`,
            ],
            [[record.id, far]],
          ),
        );
      });

      it('do not date a history row back to an untouched record', async () => {
        const record = await records[kind]();
        const updatedAt = (await stored(record.key, record.url))['updatedAt'];
        await new Promise((resolve) => setTimeout(resolve, 20));

        const at = await asRuntime([history], [named(record.id)]);

        expect(at.getTime()).toBeGreaterThan(
          Date.parse(updatedAt as string) + 10,
        );
      });

      it('are not taken from a temporary table of the same name', async () => {
        const record = await records[kind]();

        expectNow(
          await asRuntime(
            [
              `create temporary table ${table}
                 (organization_id uuid, id uuid, updated_at timestamptz)
                 on commit drop`,
              `insert into pg_temp.${table} values ($1, $2, $3)`,
              history,
            ],
            [[], [world.acme.id, record.id, far], named(record.id)],
          ),
        );
      });
    },
  );

  describe('assignees', () => {
    const save = (url: string, wanted: string[], read: string[]) =>
      patch('ada', url, {
        assigneeUserIds: wanted,
        expected: { assigneeUserIds: read },
      });
    const assigned = async (url: string) =>
      (await stored('checkpoint', url))['assigneeUserIds'];
    const sorted = (...names: string[]) => names.map(id).sort();

    it('keeps their tick beside mine', async () => {
      const url = `/checkpoints/${(await checkpoint()).id}`;
      await patch('oli', url, { assigneeUserIds: [id('con')] });

      const response = await save(url, [id('vic')], []);

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        checkpoint: { assigneeUserIds: sorted('con', 'vic') },
      });
      expect(await assigned(url)).toEqual(sorted('con', 'vic'));
    });

    it('takes off only those I unticked, and does not put back those they did', async () => {
      const start = [id('con'), id('vic')];
      const url = `/checkpoints/${(await checkpoint({ assigneeUserIds: start })).id}`;
      // They take con off and add oli.
      await patch('oli', url, { assigneeUserIds: [id('vic'), id('oli')] });

      // I untick vic; con is still ticked in my form, which I never touched.
      const response = await save(url, [id('con')], start);

      expect(response.statusCode, response.body).toBe(200);
      expect(await assigned(url)).toEqual(sorted('oli'));
    });

    it('does not try to put back a member removed while I was editing', async () => {
      const url = `/checkpoints/${(await checkpoint({ assigneeUserIds: [id('con')] })).id}`;
      await remove('oli', `/members/${id('con')}`);

      const response = await save(url, [id('con'), id('vic')], [id('con')]);

      expect(response.statusCode, response.body).toBe(200);
      expect(await assigned(url)).toEqual(sorted('vic'));
    });
  });

  describe.each(['readiness check', 'decision'] as const)(
    'deleting a %s',
    (kind) => {
      async function opened() {
        const record = await records[kind]();
        const updatedAt = async () =>
          (await stored(record.key, record.url))['updatedAt'] as string;

        return {
          ...record,
          seen: await updatedAt(),
          updatedAt,
          delete: (as: string, seen: string) =>
            remove(as, `${record.url}?unchangedSince=${seen}`),
        };
      }

      it('deletes one nobody has touched since', async () => {
        const record = await opened();

        expect((await record.delete('ada', record.seen)).statusCode).toBe(204);
      });

      it('counts a change I loaded the page after as seen', async () => {
        const record = await opened();
        await patch('oli', record.url, { title: 'Theirs' });

        const response = await record.delete('ada', await record.updatedAt());

        expect(response.statusCode, response.body).toBe(204);
      });

      it('refuses when someone else changed it since, until that too is seen', async () => {
        const record = await opened();
        await patch('oli', record.url, { title: 'Theirs' });

        const refused = await record.delete('ada', record.seen);

        expect(refused.statusCode, refused.body).toBe(409);
        expect(refused.json()).toMatchObject({
          error: { code: 'changed_elsewhere' },
        });
        expect((await get('ada', record.url)).statusCode).toBe(200);
        expect(
          (await record.delete('ada', await record.updatedAt())).statusCode,
        ).toBe(204);
      });

      it('answers 400 to a time the database cannot read', async () => {
        const record = await opened();

        for (const time of [
          '0000-01-01T00:00:00Z',
          `2027-01-01T00:00:00.${'1'.repeat(200)}Z`,
        ]) {
          expect((await record.delete('ada', time)).statusCode).toBe(400);
        }
      });

      it('does not count my own changes', async () => {
        const record = await opened();
        await patch('ada', record.url, { title: 'Mine' });

        expect((await record.delete('ada', record.seen)).statusCode).toBe(204);
      });
    },
  );

  it('counts a result a contributor recorded as someone else’s change', async () => {
    const point = await checkpoint();
    const check = await made(
      'readinessCheck',
      `/checkpoints/${point.id}/readiness-checks`,
      { title: 'Cables', ownerUserId: id('con') },
    );
    await post('con', `/readiness-checks/${check.id}/pass`, {
      testedVersion: 'v1',
    });

    const response = await remove(
      'ada',
      `/readiness-checks/${check.id}?unchangedSince=${String(check['updatedAt'])}`,
    );

    expect(response.statusCode, response.body).toBe(409);
  });
});
