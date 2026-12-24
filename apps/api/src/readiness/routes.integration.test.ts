import {
  decisionPageSchema,
  decisionResponseSchema,
  decisionStates,
  readinessCheckPageSchema,
  readinessCheckResponseSchema,
  readinessOutcomes,
} from '@relaygrid/contracts';
import {
  decisionStates as databaseDecisionStates,
  readinessOutcomes as databaseReadinessOutcomes,
} from '@relaygrid/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from '../testing/tenant-harness.js';

const kinds = [
  {
    name: 'readiness check',
    collection: 'readiness-checks',
    key: 'readinessCheck',
    subject: 'readiness_check',
    idKey: 'checkId',
    parentKey: 'checkpointId',
    status: 'outcome',
    response: readinessCheckResponseSchema,
    page: readinessCheckPageSchema,
    command: 'pass',
    after: 'passed',
    event: 'readiness_check.passed',
  },
  {
    name: 'decision',
    collection: 'decisions',
    key: 'decision',
    subject: 'decision',
    idKey: 'decisionId',
    parentKey: 'initiativeId',
    status: 'state',
    response: decisionResponseSchema,
    page: decisionPageSchema,
    command: 'decide',
    after: 'decided',
    event: 'decision.decided',
  },
] as const;

type Row = Record<string, unknown> & { id: string; ownerUserId: string | null };

describe('readiness checks and decisions (real database, real routes)', () => {
  let world: TenantWorld;
  let initiativeId: string;
  let checkpointId: string;
  let boltInitiativeId: string;
  const org = '/v1/orgs/acme';

  beforeAll(async () => {
    world = await createTenantWorld();

    const post = async (as: string, url: string, payload: object) => {
      const response = await world.request(as, {
        method: 'POST',
        url,
        payload: { ...payload },
      });

      expect(response.statusCode).toBe(201);

      return response.json() as Record<string, { id: string }>;
    };

    initiativeId = (
      await post('ada', `${org}/initiatives`, { name: 'Launch' })
    )['initiative']!.id;
    boltInitiativeId = (
      await post('bob', '/v1/orgs/bolt/initiatives', { name: 'Other' })
    )['initiative']!.id;
    const workstreams = `${org}/initiatives/${initiativeId}/workstreams`;
    const workstreamId = (await post('ada', workstreams, { name: 'Yard' }))[
      'workstream'
    ]!.id;
    checkpointId = (
      await post('ada', `${workstreams}/${workstreamId}/checkpoints`, {
        title: 'Customs cleared',
      })
    )['checkpoint']!.id;
  });

  afterAll(async () => {
    await world?.close();
  });

  it('uses the same outcomes and states as the database checks', () => {
    expect(readinessOutcomes).toEqual(databaseReadinessOutcomes);
    expect(decisionStates).toEqual(databaseDecisionStates);
  });

  describe.each(kinds)('a $name', (kind) => {
    const parentUrl = () =>
      kind.key === 'decision'
        ? `${org}/initiatives/${initiativeId}/decisions`
        : `${org}/checkpoints/${checkpointId}/readiness-checks`;
    const oneUrl = (id: string) => `${org}/${kind.collection}/${id}`;
    const parentId = () =>
      kind.key === 'decision' ? initiativeId : checkpointId;

    async function send(
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
      url: string,
      payload?: Record<string, unknown>,
      as = 'ada',
    ) {
      return world.request(as, {
        method,
        url,
        ...(payload ? { payload } : {}),
      });
    }

    const rowOf = (response: { json(): unknown }) =>
      (response.json() as Record<string, Row>)[kind.key]!;

    async function create(payload: Record<string, unknown>) {
      const response = await send('POST', parentUrl(), payload);

      expect(response.statusCode).toBe(201);
      expect(kind.response.safeParse(response.json()).success).toBe(true);

      return rowOf(response);
    }

    async function eventsOf(id: string) {
      const activity = await world.database.owner.pool.query(
        `select type, payload from activity_events
          where subject_id = $1 and subject_type = $2
          order by created_at, id`,
        [id, kind.subject],
      );
      const outbox = await world.database.owner.pool.query(
        `select type, payload from outbox_events
          where payload->>$2 = $1 order by id`,
        [id, kind.idKey],
      );

      return {
        activity: activity.rows as { type: string; payload: unknown }[],
        outbox: outbox.rows as { type: string; payload: unknown }[],
      };
    }

    it('is created, changed, commanded, and deleted, with an event for each change and none otherwise', async () => {
      const created = await create({ title: 'Lifecycle' });
      const url = oneUrl(created.id);
      const owner = world.user('con').id;

      const changed = await send('PATCH', url, {
        title: 'Lifecycle, renamed',
        ownerUserId: owner,
      });
      expect(rowOf(changed)).toMatchObject({
        title: 'Lifecycle, renamed',
        ownerUserId: owner,
      });
      await send('PATCH', url, { title: 'Lifecycle, renamed' });

      const done = await send('POST', `${url}/${kind.command}`);
      expect(rowOf(done)[kind.status]).toBe(kind.after);
      const again = await send('POST', `${url}/${kind.command}`);
      expect(again.statusCode).toBe(200);
      expect(rowOf(again)).toEqual(rowOf(done));

      expect((await send('DELETE', url)).statusCode).toBe(204);
      expect((await send('GET', url)).statusCode).toBe(404);
      expect((await send('DELETE', url)).statusCode).toBe(404);

      const events = await eventsOf(created.id);
      const types = [
        `${kind.subject}.created`,
        `${kind.subject}.updated`,
        kind.event,
        `${kind.subject}.deleted`,
      ];
      expect(events.activity.map((event) => event.type)).toEqual(types);
      expect(events.outbox.map((event) => event.type)).toEqual(types);
      expect(events.activity[1]!.payload).toEqual({
        changes: {
          title: { from: 'Lifecycle', to: 'Lifecycle, renamed' },
          ownerUserId: { from: null, to: owner },
        },
      });
      // The outbox names what changed, never who.
      expect(events.outbox[1]!.payload).toEqual({
        [kind.idKey]: created.id,
        [kind.parentKey]: parentId(),
        changedFields: ['title', 'ownerUserId'],
      });
      expect(JSON.stringify(events.outbox)).not.toContain(owner);
    });

    it('takes only an active member of the organization as owner', async () => {
      const kept = await create({ title: 'Owner rules' });

      for (const name of ['bob', 'gone', 'loner']) {
        const ownerUserId = world.user(name).id;

        for (const response of [
          await send('POST', parentUrl(), { title: 'No', ownerUserId }),
          await send('PATCH', oneUrl(kept.id), { ownerUserId }),
        ]) {
          expect(response.statusCode).toBe(400);
          expect(response.json()).toMatchObject({
            error: {
              fields: [{ path: 'ownerUserId', code: 'not_active_member' }],
            },
          });
        }
      }

      expect(rowOf(await send('GET', oneUrl(kept.id))).ownerUserId).toBeNull();
      expect((await eventsOf(kept.id)).activity).toHaveLength(1);
    });

    it('shows an owner to contributors and viewers only when it is themselves', async () => {
      const mine = await create({
        title: 'Owned by con',
        ownerUserId: world.user('con').id,
      });
      const theirs = await create({
        title: 'Owned by oli',
        ownerUserId: world.user('oli').id,
      });

      for (const [as, expected] of [
        ['oli', [world.user('con').id, world.user('oli').id]],
        ['con', [world.user('con').id, null]],
        ['vic', [null, null]],
      ] as const) {
        const listed = await send(
          'GET',
          `${parentUrl()}?limit=100`,
          undefined,
          as,
        );
        const rows = kind.page.parse(listed.json()).items;
        const seen = [];

        for (const { id } of [mine, theirs]) {
          const one = rowOf(await send('GET', oneUrl(id), undefined, as));
          expect(rows.find((row) => row.id === id)?.ownerUserId).toBe(
            one.ownerUserId,
          );
          seen.push(one.ownerUserId);
        }

        expect(seen).toEqual(expected);
      }
    });

    it('pages through the records of one parent without repeats or gaps', async () => {
      // The same title twice, so the id has to break the tie.
      for (const title of ['Page b', 'Page a', 'Page a']) {
        await create({ title });
      }

      const all = kind.page.parse(
        (await send('GET', `${parentUrl()}?limit=100`)).json(),
      ).items;
      const seen: string[] = [];
      let cursor: string | null = null;

      do {
        const page: { items: { id: string }[]; nextCursor: string | null } =
          kind.page.parse(
            (
              await send(
                'GET',
                `${parentUrl()}?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
              )
            ).json(),
          );
        seen.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
      } while (cursor);

      expect(seen).toEqual(all.map((item) => item.id));
      expect(new Set(seen).size).toBe(seen.length);
    });

    it("answers 404 for another organization's record or parent", async () => {
      const mine = await create({ title: 'Stays private' });

      for (const [method, url] of [
        ['GET', `/v1/orgs/bolt/${kind.collection}/${mine.id}`],
        ['DELETE', `/v1/orgs/bolt/${kind.collection}/${mine.id}`],
        ['POST', `/v1/orgs/bolt/${kind.collection}/${mine.id}/${kind.command}`],
        ['GET', parentUrl().replace('/acme/', '/bolt/')],
      ] as const) {
        expect((await send(method, url, undefined, 'bob')).statusCode).toBe(
          404,
        );
      }

      expect((await send('GET', oneUrl(mine.id))).statusCode).toBe(200);
      expect((await eventsOf(mine.id)).activity).toHaveLength(1);
    });
  });

  it('orders decisions by due date, none last, and pages in that order', async () => {
    const url = `/v1/orgs/bolt/initiatives/${boltInitiativeId}/decisions`;

    for (const [title, dueDate] of [
      ['A, no date', null],
      ['Z, soon', '2027-01-01'],
      ['B, later', '2027-02-01'],
    ] as const) {
      await world.request('bob', {
        method: 'POST',
        url,
        payload: { title, dueDate },
      });
    }

    const titles: string[] = [];
    let cursor: string | null = null;

    do {
      const response = await world.request('bob', {
        url: `${url}?limit=1${cursor ? `&cursor=${cursor}` : ''}`,
      });
      const page = decisionPageSchema.parse(response.json());
      titles.push(...page.items.map((item) => item.title));
      cursor = page.nextCursor;
    } while (cursor);

    expect(titles).toEqual(['Z, soon', 'B, later', 'A, no date']);
  });

  it('refuses to decide a cancelled decision, or cancel a decided one, until reopened', async () => {
    const created = await world.request('ada', {
      method: 'POST',
      url: `${org}/initiatives/${initiativeId}/decisions`,
      payload: { title: 'Which carrier?' },
    });
    const url = `${org}/decisions/${decisionResponseSchema.parse(created.json()).decision.id}`;
    const command = async (name: string) =>
      world.request('ada', { method: 'POST', url: `${url}/${name}` });

    for (const [first, refused, status] of [
      ['cancel', 'decide', 'cancelled'],
      ['decide', 'cancel', 'decided'],
    ] as const) {
      await command(first);
      const response = await command(refused);

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        error: {
          code: 'invalid_status_change',
          message: `The decision is ${status}, so that change does not apply.`,
        },
      });
      expect((await command('reopen')).statusCode).toBe(200);
    }
  });

  it('records what a result was tested on, keeps it through a reset, and never carries it to a new result', async () => {
    const created = await world.request('ada', {
      method: 'POST',
      url: `${org}/checkpoints/${checkpointId}/readiness-checks`,
      payload: { title: 'Login works' },
    });
    const { id } = readinessCheckResponseSchema.parse(
      created.json(),
    ).readinessCheck;
    const url = `${org}/readiness-checks/${id}`;
    const command = async (name: string, payload?: Record<string, unknown>) =>
      world.request('ada', {
        method: 'POST',
        url: `${url}/${name}`,
        ...(payload ? { payload } : {}),
      });
    const heldBy = async (name: string, payload?: Record<string, unknown>) => {
      const response = await command(name, payload);

      expect(response.statusCode).toBe(200);
      const { outcome, testedVersion, testedNote } =
        readinessCheckResponseSchema.parse(response.json()).readinessCheck;

      return [outcome, testedVersion, testedNote];
    };
    const eventCount = async () =>
      (
        await world.database.owner.pool.query(
          'select 1 from activity_events where subject_id = $1',
          [id],
        )
      ).rowCount;
    const half = { testedVersion: 'build-12', testedNote: 'Half built' };

    expect(
      await heldBy('pass', { ...half, testedVersion: ' build-12 ' }),
    ).toEqual(['passed', 'build-12', 'Half built']);

    // A retry, with or without the evidence, writes nothing.
    const written = await eventCount();
    await heldBy('pass', half);
    await heldBy('pass');
    expect(await eventCount()).toBe(written);

    // A retest replaces both: the old note does not stay beside a new version.
    expect(await heldBy('pass', { testedVersion: 'build-20' })).toEqual([
      'passed',
      'build-20',
      null,
    ]);
    expect(await eventCount()).toBe(written! + 1);
    expect(await heldBy('reset')).toEqual(['pending', 'build-20', null]);
    expect(await heldBy('fail')).toEqual(['failed', null, null]);

    const before = await eventCount();

    for (const body of [
      { testedVersion: 'two\nlines' },
      { testedVersion: 'x'.repeat(121) },
      { testedNote: '  ' },
      { outcome: 'passed' },
    ]) {
      expect((await command('pass', body)).statusCode).toBe(400);
    }

    expect(await eventCount()).toBe(before);

    // The history keeps the earlier notes; the outbox never carries them.
    const activity = await world.database.owner.pool.query(
      `select payload from activity_events
        where subject_id = $1 and type = 'readiness_check.passed'
        order by created_at, id`,
      [id],
    );
    expect(activity.rows[0]).toEqual({
      payload: { from: 'pending', to: 'passed', ...half },
    });
    const outbox = await world.database.owner.pool.query(
      `select payload from outbox_events where payload->>'checkId' = $1`,
      [id],
    );
    expect(JSON.stringify(outbox.rows)).not.toContain('build-');
    expect(JSON.stringify(outbox.rows)).not.toContain('Half built');

    await expect(
      world.database.owner.pool.query(
        `update readiness_checks set tested_version = '  ' where id = $1`,
        [id],
      ),
    ).rejects.toThrow('readiness_checks_tested_version_valid');
    await expect(
      world.database.owner.pool.query(
        'update readiness_checks set tested_note = $2 where id = $1',
        [id, 'x'.repeat(501)],
      ),
    ).rejects.toThrow('readiness_checks_tested_note_valid');
  });
});
