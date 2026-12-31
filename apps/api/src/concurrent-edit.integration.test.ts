import { afterEach, beforeEach, describe, expect, it } from 'vitest';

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
