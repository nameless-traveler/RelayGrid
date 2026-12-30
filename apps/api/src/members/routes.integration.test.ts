import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from '../testing/tenant-harness.js';

// Acme: ada (owner), oli (operator), con (contributor), vic (viewer), dual
// (owner). A new world for each test, since these change who belongs.
describe('members', () => {
  let world: TenantWorld;

  beforeEach(async () => {
    world = await createTenantWorld({
      changeStream: { intervalMs: 50, lifetimeMs: 4000 },
    });
  });

  afterEach(async () => {
    await world?.close();
  });

  const org = '/v1/orgs/acme';
  const id = (name: string) => world.user(name).id;

  const get = (as: string, url: string) =>
    world.request(as, { url: `${org}${url}` });
  const post = (as: string, url: string, payload: object = {}) =>
    world.request(as, { method: 'POST', url: `${org}${url}`, payload });
  const patch = (as: string, url: string, payload: object) =>
    world.request(as, { method: 'PATCH', url: `${org}${url}`, payload });
  const change = (as: string, who: string, role: string) =>
    patch(as, `/members/${id(who)}`, { role });
  const remove = (as: string, who: string) =>
    world.request(as, { method: 'DELETE', url: `${org}/members/${id(who)}` });

  const codeOf = (response: { json(): unknown }) =>
    (response.json() as { error: { code: string } }).error.code;

  const query = async <Row>(text: string, values: unknown[] = []) =>
    (await world.database.owner.pool.query(text, values)).rows as Row[];

  const roleOf = async (who: string) =>
    (
      await query<{ role: string; removed: boolean }>(
        `select role, removed_at is not null as removed from memberships
         where organization_id = $1 and user_id = $2`,
        [world.acme.id, id(who)],
      )
    )[0];

  const owners = async () =>
    (
      await query<{ count: number }>(
        `select count(*)::int as count from memberships
         where organization_id = $1 and role = 'owner' and removed_at is null`,
        [world.acme.id],
      )
    )[0]!.count;

  /** The body of a `201`, by the name of its one record. */
  async function made<Key extends string>(
    key: Key,
    url: string,
    payload: object,
  ): Promise<string> {
    const response = await post('ada', url, payload);

    expect(response.statusCode, response.body).toBe(201);

    return (response.json() as Record<Key, { id: string }>)[key].id;
  }

  async function commanded(url: string, payload: object = {}) {
    const response = await post('ada', url, payload);

    expect(response.statusCode, response.body).toBe(200);
  }

  /** One finished and one unfinished record of each kind, all naming `who`. */
  async function workOf(who: string) {
    const ownerUserId = id(who);
    const initiative = await made('initiative', '/initiatives', {
      name: 'Open initiative',
      status: 'active',
      ownerUserId,
    });
    const done = await made('initiative', '/initiatives', {
      name: 'Done initiative',
      status: 'completed',
      ownerUserId,
    });
    const stream = await made(
      'workstream',
      `/initiatives/${initiative}/workstreams`,
      { name: 'Open stream', ownerUserId },
    );
    const doneStream = await made(
      'workstream',
      `/initiatives/${done}/workstreams`,
      { name: 'Done stream', ownerUserId },
    );
    const checkpoints = `/initiatives/${initiative}/workstreams/${stream}/checkpoints`;
    const checkpoint = await made('checkpoint', checkpoints, {
      title: 'Open checkpoint',
      assigneeUserIds: [ownerUserId, id('oli')],
    });
    const doneCheckpoint = await made('checkpoint', checkpoints, {
      title: 'Done checkpoint',
      assigneeUserIds: [ownerUserId],
    });
    await commanded(`/checkpoints/${doneCheckpoint}/complete`);
    const check = await made(
      'readinessCheck',
      `/checkpoints/${checkpoint}/readiness-checks`,
      { title: 'Open check', ownerUserId },
    );
    const doneCheck = await made(
      'readinessCheck',
      `/checkpoints/${checkpoint}/readiness-checks`,
      { title: 'Passed check', ownerUserId },
    );
    await commanded(`/readiness-checks/${doneCheck}/pass`, {
      testedVersion: 'build-1',
    });
    const decision = await made(
      'decision',
      `/initiatives/${initiative}/decisions`,
      { title: 'Open decision', ownerUserId },
    );
    const doneDecision = await made(
      'decision',
      `/initiatives/${initiative}/decisions`,
      { title: 'Made decision', ownerUserId },
    );
    await commanded(`/decisions/${doneDecision}/decide`);

    return {
      initiative,
      done,
      stream,
      doneStream,
      checkpoint,
      doneCheckpoint,
      check,
      doneCheck,
      decision,
      doneDecision,
    };
  }

  /** Who each record names now: user ids, sorted for assignees. */
  async function named(work: Awaited<ReturnType<typeof workOf>>) {
    const owner = async (table: string, record: string) =>
      (
        await query<{ user_id: string | null }>(
          `select m.user_id from ${table} r
           left join memberships m on m.id = r.owner_membership_id
           where r.id = $1`,
          [record],
        )
      )[0]!.user_id;
    const assignees = async (record: string) =>
      (
        await query<{ user_id: string }>(
          `select m.user_id from checkpoint_assignees a
           join memberships m on m.id = a.membership_id
           where a.checkpoint_id = $1`,
          [record],
        )
      )
        .map((row) => row.user_id)
        .sort();

    return {
      initiative: await owner('initiatives', work.initiative),
      done: await owner('initiatives', work.done),
      stream: await owner('workstreams', work.stream),
      doneStream: await owner('workstreams', work.doneStream),
      checkpoint: await assignees(work.checkpoint),
      doneCheckpoint: await assignees(work.doneCheckpoint),
      check: await owner('readiness_checks', work.check),
      doneCheck: await owner('readiness_checks', work.doneCheck),
      decision: await owner('decision_records', work.decision),
      doneDecision: await owner('decision_records', work.doneDecision),
    };
  }

  /** The history rows written for removing or reopening, oldest first. */
  const historySince = (at: string) =>
    query<{
      subject_type: string;
      subject_id: string;
      type: string;
      payload: Record<string, unknown>;
      actor: string;
    }>(
      `select e.subject_type, e.subject_id, e.type, e.payload, m.user_id as actor
       from activity_events e join memberships m on m.id = e.actor_membership_id
       where e.created_at > $1 order by e.created_at, e.subject_type`,
      [at],
    );

  const now = async () =>
    (await query<{ now: string }>('select now()::text as now'))[0]!.now;

  it('lets an owner give anyone any role, and records it', async () => {
    const before = await now();
    const changed = await change('ada', 'con', 'operator');

    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toEqual({
      member: {
        userId: id('con'),
        name: 'con',
        email: 'con@example.com',
        role: 'operator',
      },
    });
    // At once: the new operator may list the members.
    expect((await get('con', '/members')).statusCode).toBe(200);
    expect(await historySince(before)).toMatchObject([
      {
        type: 'member.role_changed',
        payload: { from: 'contributor', to: 'operator' },
        actor: id('ada'),
      },
    ]);

    // The same role again writes nothing.
    const again = await now();
    expect((await change('ada', 'con', 'operator')).statusCode).toBe(200);
    expect(await historySince(again)).toEqual([]);
    // An owner may step down while another owner stays.
    expect((await change('ada', 'ada', 'viewer')).statusCode).toBe(200);
  });

  it('lets an operator switch only contributors and viewers, between those two', async () => {
    for (const [who, role, status] of [
      ['con', 'viewer', 200],
      ['vic', 'contributor', 200],
      ['con', 'operator', 403],
      ['con', 'owner', 403],
      ['ada', 'viewer', 403],
      ['oli', 'viewer', 403],
      ['oli', 'owner', 403],
    ] as const) {
      expect(
        (await change('oli', who, role)).statusCode,
        `${who} ${role}`,
      ).toBe(status);
    }

    // con is now a viewer and vic a contributor: neither may change anyone.
    for (const as of ['con', 'vic']) {
      expect((await change(as, 'oli', 'viewer')).statusCode, as).toBe(403);
      expect((await change(as, as, 'owner')).statusCode, as).toBe(403);
    }

    expect(await roleOf('oli')).toMatchObject({ role: 'operator' });
  });

  it('keeps the last owner: not demoted, not removed, and not leaving', async () => {
    expect((await change('ada', 'dual', 'viewer')).statusCode).toBe(200);

    for (const refused of [
      await change('ada', 'ada', 'operator'),
      await remove('ada', 'ada'),
    ]) {
      expect(refused.statusCode).toBe(409);
      expect(codeOf(refused)).toBe('last_owner');
    }

    expect(await roleOf('ada')).toEqual({ role: 'owner', removed: false });
    // With another owner again, the first may leave.
    expect((await change('ada', 'dual', 'owner')).statusCode).toBe(200);
    expect((await remove('ada', 'ada')).statusCode).toBe(204);
    expect(await owners()).toBe(1);
  });

  it.each([
    ['leave', () => [remove('ada', 'ada'), remove('dual', 'dual')]],
    ['remove each other', () => [remove('ada', 'dual'), remove('dual', 'ada')]],
    [
      'demote each other',
      () => [change('ada', 'dual', 'viewer'), change('dual', 'ada', 'viewer')],
    ],
  ])(
    'still has one owner when two owners %s at the same moment',
    async (_how, both) => {
      const answers = (await Promise.all(both())).map((one) => one.statusCode);

      // One goes through. The other finds it is the last, or no longer allowed.
      expect(answers.filter((status) => status < 300)).toHaveLength(1);
      expect(await owners()).toBe(1);
    },
  );

  it('lets an operator remove contributors and viewers, and no one remove above their role', async () => {
    expect((await remove('oli', 'ada')).statusCode).toBe(403);
    expect((await remove('con', 'vic')).statusCode).toBe(403);
    expect((await remove('vic', 'con')).statusCode).toBe(403);
    expect((await change('ada', 'dual', 'operator')).statusCode).toBe(200);
    expect((await remove('oli', 'dual')).statusCode).toBe(403);
    expect((await remove('oli', 'vic')).statusCode).toBe(204);
    expect((await remove('oli', 'con')).statusCode).toBe(204);
    expect(await roleOf('con')).toMatchObject({ removed: true });
  });

  it.each(['oli', 'con', 'vic', 'dual'])(
    'lets %s leave, who then has no access at all',
    async (who) => {
      expect((await remove(who, who)).statusCode).toBe(204);
      expect((await get(who, '')).statusCode).toBe(404);
      expect((await remove(who, who)).statusCode).toBe(404);

      const mine = await world.request(who, { url: '/v1/orgs' });

      expect(mine.body).not.toContain('acme');
      expect(
        await query(
          `select type from activity_events where type like 'member.%'`,
        ),
      ).toEqual([{ type: 'member.left' }]);
    },
  );

  it('tells a manager about anyone, and everyone else only about themselves', async () => {
    const details = async (as: string, who: string) =>
      (await get(as, `/members/${who}`)).json() as {
        assignableRoles: string[];
        removable: boolean;
      };

    expect(await details('oli', id('ada'))).toMatchObject({
      assignableRoles: [],
      removable: false,
    });
    expect(await details('oli', id('con'))).toMatchObject({
      assignableRoles: ['contributor', 'viewer'],
      removable: true,
    });
    expect(await details('con', id('con'))).toMatchObject({
      assignableRoles: [],
      removable: true,
    });

    // Not even whether someone is a member.
    for (const who of [id('ada'), id('loner'), id('gone')]) {
      expect((await get('con', `/members/${who}`)).statusCode).toBe(403);
      expect((await remove('con', 'loner')).statusCode).toBe(403);
    }

    // Nobody without an active membership here: the same answer.
    for (const who of [id('bob'), id('loner'), id('gone'), 'nope']) {
      expect((await get('ada', `/members/${who}`)).statusCode, who).toBe(404);
    }

    expect((await change('ada', 'gone', 'viewer')).statusCode).toBe(404);
    expect((await remove('ada', 'bob')).statusCode).toBe(404);
    // An id in capitals is the same member.
    expect(
      (await get('con', `/members/${id('con').toUpperCase()}`)).statusCode,
    ).toBe(200);
  });

  it('takes a removed member off unfinished work, keeps finished work, and records each change', async () => {
    const work = await workOf('con');
    const con = id('con');
    const oli = id('oli');
    const details = await get('ada', `/members/${con}`);

    expect(details.json()).toMatchObject({
      unfinishedWork: {
        initiatives: 1,
        workstreams: 1,
        checkpoints: 1,
        readinessChecks: 1,
        decisions: 1,
        invitations: 0,
      },
    });

    const before = await now();

    expect((await remove('ada', 'con')).statusCode).toBe(204);
    expect(await named(work)).toEqual({
      initiative: null,
      done: con,
      stream: null,
      doneStream: con,
      checkpoint: [oli],
      doneCheckpoint: [con],
      check: null,
      doneCheck: con,
      decision: null,
      doneDecision: con,
    });

    const history = await historySince(before);
    const cleared = { ownerUserId: { from: con, to: null } };

    expect(history.every((row) => row.actor === id('ada'))).toBe(true);
    expect(
      history.map((row) => [row.type, row.subject_id, row.payload]),
    ).toEqual(
      expect.arrayContaining([
        ['initiative.updated', work.initiative, { changes: cleared }],
        ['workstream.updated', work.stream, { changes: cleared }],
        [
          'checkpoint.updated',
          work.checkpoint,
          {
            changes: {
              assigneeUserIds: { from: [con, oli].sort(), to: [oli] },
            },
          },
        ],
        ['readiness_check.updated', work.check, { changes: cleared }],
        ['decision.updated', work.decision, { changes: cleared }],
        ['member.removed', expect.any(String), { role: 'contributor' }],
      ]),
    );
    expect(history).toHaveLength(6);

    // Nobody is told by email or in the app.
    const events = await query<{ type: string }>(
      `select type from outbox_events where created_at > $1`,
      [before],
    );
    expect(events).toEqual([{ type: 'member.removed' }]);
  });

  it('drops someone who left from finished work when it is opened again', async () => {
    const work = await workOf('con');
    const con = id('con');
    expect((await remove('ada', 'con')).statusCode).toBe(204);

    // Still finished: the name stays.
    expect(
      (await patch('ada', `/initiatives/${work.done}`, { status: 'cancelled' }))
        .statusCode,
    ).toBe(200);
    expect(await named(work)).toMatchObject({ done: con, doneStream: con });

    const before = await now();
    const reopened = await post(
      'ada',
      `/checkpoints/${work.doneCheckpoint}/reopen`,
    );
    expect(reopened.json()).toMatchObject({
      checkpoint: { assigneeUserIds: [] },
    });
    await commanded(`/readiness-checks/${work.doneCheck}/reset`);
    await commanded(`/decisions/${work.doneDecision}/reopen`);
    const active = await patch('ada', `/initiatives/${work.done}`, {
      status: 'active',
    });
    expect(active.json()).toMatchObject({ initiative: { ownerUserId: null } });

    expect(await named(work)).toMatchObject({
      done: null,
      doneStream: null,
      doneCheckpoint: [],
      doneCheck: null,
      doneDecision: null,
    });
    const history = await historySince(before);
    expect(
      history
        .filter((row) => row.type.endsWith('.updated'))
        .map((row) => row.subject_id)
        .sort(),
    ).toEqual(
      [
        work.done,
        work.doneStream,
        work.doneCheckpoint,
        work.doneCheck,
        work.doneDecision,
      ].sort(),
    );
  });

  it('keeps a member who is still here when finished work is opened again', async () => {
    const work = await workOf('con');
    const con = id('con');

    await commanded(`/checkpoints/${work.doneCheckpoint}/reopen`);
    await commanded(`/readiness-checks/${work.doneCheck}/reset`);
    await commanded(`/decisions/${work.doneDecision}/reopen`);
    expect(
      (await patch('ada', `/initiatives/${work.done}`, { status: 'active' }))
        .statusCode,
    ).toBe(200);

    expect(await named(work)).toMatchObject({
      done: con,
      doneStream: con,
      doneCheckpoint: [con],
      doneCheck: con,
      doneDecision: con,
    });
  });

  it('does not give old assignments back to someone invited again', async () => {
    const work = await workOf('con');
    await remove('ada', 'con');
    await post('ada', '/invitations', {
      email: 'con@example.com',
      role: 'contributor',
    });
    const accepted = await world.request('con', {
      method: 'POST',
      url: '/v1/invitations/accept',
      payload: { token: world.invitationEmails.at(-1)!.token },
    });

    expect(accepted.statusCode).toBe(200);
    expect(await named(work)).toMatchObject({
      initiative: null,
      checkpoint: [id('oli')],
      // Finished work never stopped naming them.
      done: id('con'),
    });
  });

  it('withdraws the invitations a member sent and may no longer send', async () => {
    const invite = async (as: string, email: string, role: string) =>
      expect((await post(as, '/invitations', { email, role })).statusCode).toBe(
        201,
      );
    const waiting = async () =>
      (
        (await get('ada', '/invitations')).json() as {
          items: { email: string }[];
        }
      ).items.map((item) => item.email);

    await invite('dual', 'a-owner@x.test', 'owner');
    await invite('dual', 'b-viewer@x.test', 'viewer');
    await invite('oli', 'c-viewer@x.test', 'viewer');
    await invite('ada', 'd-owner@x.test', 'owner');

    expect((await change('ada', 'dual', 'operator')).statusCode).toBe(200);
    expect(await waiting()).toEqual([
      'b-viewer@x.test',
      'c-viewer@x.test',
      'd-owner@x.test',
    ]);

    expect((await change('ada', 'dual', 'contributor')).statusCode).toBe(200);
    expect(await waiting()).toEqual(['c-viewer@x.test', 'd-owner@x.test']);

    expect((await remove('ada', 'oli')).statusCode).toBe(204);
    expect(await waiting()).toEqual(['d-owner@x.test']);
    expect(
      await query(
        `select count(*)::int as count from activity_events
         where type = 'invitation.withdrawn'`,
      ),
    ).toEqual([{ count: 3 }]);
  });

  it('withdraws them also when the sender leaves or steps down', async () => {
    await post('ada', '/invitations', {
      email: 'a@x.test',
      role: 'owner',
    });
    expect((await change('ada', 'ada', 'viewer')).statusCode).toBe(200);
    await post('dual', '/invitations', { email: 'b@x.test', role: 'viewer' });
    expect((await change('dual', 'ada', 'owner')).statusCode).toBe(200);
    expect((await remove('dual', 'dual')).statusCode).toBe(204);

    expect((await get('ada', '/invitations')).json()).toMatchObject({
      items: [],
    });
  });

  // One statement takes 65,535 parameters at most: a history row binds six.
  it('removes a member with more unfinished records than one statement can take', async () => {
    const work = await workOf('con');
    const values = [world.acme.id, id('con')];
    const membership = `(select id from memberships
      where organization_id = $1 and user_id = $2)`;

    await query(
      `insert into decision_records
         (organization_id, initiative_id, title, owner_membership_id)
       select $1, $3, 'Bulk ' || n, ${membership}
       from generate_series(1, 11000) n`,
      [...values, work.initiative],
    );
    await query(
      `with made as (
         insert into checkpoints (organization_id, workstream_id, title)
         select $1, $3, 'Bulk ' || n from generate_series(1, 2500) n
         returning id
       )
       insert into checkpoint_assignees
         (organization_id, checkpoint_id, membership_id)
       select $1, id, ${membership} from made`,
      [...values, work.stream],
    );

    const removed = await remove('ada', 'con');

    expect(removed.statusCode, removed.body).toBe(204);
    expect(
      await query(
        `select subject_type, count(*)::int as count from activity_events
         where type in ('decision.updated', 'checkpoint.updated')
         group by subject_type order by subject_type`,
      ),
    ).toEqual([
      { subject_type: 'checkpoint', count: 2501 },
      { subject_type: 'decision', count: 11001 },
    ]);
  }, 60_000);

  // The reopen must not overwrite an owner named while it runs.
  it('keeps an owner named for a workstream while its initiative is reopened', async () => {
    const work = await workOf('con');
    await remove('ada', 'con');
    const before = await now();
    const client = await world.database.owner.pool.connect();

    try {
      // Holding the row puts both requests in line for it, the naming first.
      await client.query('begin');
      await client.query('select 1 from workstreams where id = $1 for update', [
        work.doneStream,
      ]);
      const naming = patch(
        'oli',
        `/initiatives/${work.done}/workstreams/${work.doneStream}`,
        { ownerUserId: id('vic') },
      ).then((response) => response);
      await delay(300);
      const reopened = patch('ada', `/initiatives/${work.done}`, {
        status: 'active',
      }).then((response) => response);
      await delay(300);
      await client.query('commit');

      expect((await naming).statusCode).toBe(200);
      expect((await reopened).statusCode).toBe(200);
    } finally {
      client.release();
    }

    expect((await named(work)).doneStream).toBe(id('vic'));
    const history = await historySince(before);
    expect(
      history
        .filter((row) => row.subject_id === work.doneStream)
        .map((row) => row.payload),
    ).toEqual([
      { changes: { ownerUserId: { from: id('con'), to: id('vic') } } },
    ]);
  });

  describe('former members', () => {
    const listed = async (as: string, query = '') =>
      (await get(as, `/former-members${query}`)).json() as {
        items: { userId: string; name: string }[];
        nextCursor: string | null;
      };
    const names = async () =>
      (await listed('ada')).items.map((item) => item.name).sort();
    const tables = [
      'initiatives',
      'workstreams',
      'readiness_checks',
      'decision_records',
    ];

    it('are named to owners and operators only while something still names them', async () => {
      await workOf('con');
      expect(await names()).toEqual([]);

      // One left with finished work, and one who never had any.
      await remove('ada', 'con');
      await remove('ada', 'vic');
      expect(await listed('ada')).toEqual({
        items: [{ userId: id('con'), name: 'con' }],
        nextCursor: null,
      });
      expect((await get('dual', '/former-members')).statusCode).toBe(200);
      expect((await get('con', '/former-members')).statusCode).toBe(404);

      // Back again, they are a member, not a former one.
      await post('ada', '/invitations', {
        email: 'con@example.com',
        role: 'viewer',
      });
      await world.request('con', {
        method: 'POST',
        url: '/v1/invitations/accept',
        payload: { token: world.invitationEmails.at(-1)!.token },
      });
      expect(await names()).toEqual([]);
      expect((await get('con', '/former-members')).statusCode).toBe(403);
    });

    it.each([...tables, 'checkpoint_assignees'])(
      'include one whom only %s still names',
      async (kept) => {
        await workOf('con');
        await remove('ada', 'con');
        const forget = (table: string) =>
          query(
            table === 'checkpoint_assignees'
              ? 'delete from checkpoint_assignees'
              : `update ${table} set owner_membership_id = null`,
          );

        for (const table of [...tables, 'checkpoint_assignees']) {
          if (table !== kept) await forget(table);
        }

        expect(await names()).toEqual(['con']);
        await forget(kept);
        expect(await names()).toEqual([]);
      },
    );

    // The world's matrix has no former member whom anything names.
    it('are never named to another organization, even to someone in both', async () => {
      // `dual` owns in Acme and views in Bolt; make them an owner there too.
      await query(
        "update memberships set role = 'owner' where organization_id = $1 and user_id = $2",
        [world.bolt.id, id('dual')],
      );
      await workOf('con');
      await remove('ada', 'con');
      const ofBolt = async () =>
        (
          await world.request('dual', {
            url: '/v1/orgs/bolt/former-members',
          })
        ).json() as { items: unknown[] };

      expect(await names()).toEqual(['con']);
      expect((await ofBolt()).items).toEqual([]);
      // Someone who left Bolt, and is named nowhere there, stays unnamed
      // though Acme's records name them.
      await world.addMember(world.bolt.id, 'vic', 'viewer');
      await workOf('vic');
      await world.removeMember(world.bolt.id, 'vic');
      expect((await ofBolt()).items).toEqual([]);
      expect(await names()).toEqual(['con']);
      expect(
        (await world.request('bob', { url: `${org}/former-members` }))
          .statusCode,
      ).toBe(404);
    });

    it('include who added a file or recorded a result, and owned nothing', async () => {
      const work = await workOf('vic');

      await post('oli', `/readiness-checks/${work.check}/fail`, {
        testedVersion: 'build-2',
      });
      const added = await query(
        `insert into attachments (organization_id, checkpoint_id, file_name,
           content_type, size_bytes, uploaded_by_membership_id, uploaded_at,
           object_key)
         select organization_id, $2, 'a.txt', 'text/plain', 1, id, now(), 'k'
         from memberships where organization_id = $1 and user_id = $3
         returning id`,
        [world.acme.id, work.doneCheckpoint, id('con')],
      );
      expect(added).toHaveLength(1);
      await remove('ada', 'oli');
      await remove('ada', 'con');

      expect(await names()).toEqual(['con', 'oli']);
    });

    // The review history of a check names whoever passed, failed, or reset it,
    // even after the check is reset and owned by someone else, so the list has
    // to name them too, or the page could not mark them as former.
    it('include one whom only the review history of a reset check names', async () => {
      const work = await workOf('vic');

      await post('oli', `/readiness-checks/${work.check}/fail`, {
        testedVersion: 'build-2',
      });
      await post('oli', `/readiness-checks/${work.check}/reset`);
      await remove('ada', 'oli');
      await query(
        `update readiness_checks set owner_membership_id = null
         where organization_id = $1`,
        [world.acme.id],
      );
      for (const table of tables.filter((t) => t !== 'readiness_checks')) {
        await query(`update ${table} set owner_membership_id = null`);
      }
      await query('delete from checkpoint_assignees');

      const reviews = (
        await get('ada', `/readiness-checks/${work.check}/reviews`)
      ).json() as {
        items: { action: string; reviewer: { userId: string } | null }[];
      };
      expect(
        reviews.items.map((item) => [item.action, item.reviewer?.userId]),
      ).toEqual([
        ['reset', id('oli')],
        ['failed', id('oli')],
      ]);
      expect(await names()).toEqual(['oli']);
    });

    it('are read a page at a time, by their name or else their address', async () => {
      await workOf('con');
      await workOf('vic');
      await query("update users set name = ' ' where id = $1", [id('con')]);
      await remove('ada', 'con');
      await remove('ada', 'vic');

      const first = await listed('ada', '?limit=1');
      const second = await listed('ada', `?limit=1&cursor=${first.nextCursor}`);

      expect(second.nextCursor).toBeNull();
      expect(
        [...first.items, ...second.items].map((item) => item.name).sort(),
      ).toEqual(['con@example.com', 'vic']);
    });
  });

  describe('while a membership is changing', () => {
    /** Whether some request waits for the membership lock. */
    const someoneWaits = async () =>
      (
        await query<{ count: number }>(
          `select count(*)::int as count from pg_locks
           where locktype = 'advisory' and not granted`,
        )
      )[0]!.count;

    it('makes every write that names a member wait, and then refuses one who was removed', async () => {
      const work = await workOf('vic');
      const con = id('con');
      const client = await world.database.owner.pool.connect();

      try {
        // A removal in progress: the lock is held and not yet committed.
        await client.query('begin');
        await client.query(
          'select pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`members:${world.acme.id}`],
        );
        await client.query(
          `update memberships set removed_at = now()
           where organization_id = $1 and user_id = $2`,
          [world.acme.id, con],
        );

        let answered = 0;
        const counted = <Result>(request: Promise<Result>) =>
          request.then((result) => ((answered += 1), result));
        const streams = `/initiatives/${work.initiative}/workstreams`;
        const requests = [
          post('ada', '/initiatives', { name: 'x', ownerUserId: con }),
          patch('ada', `/initiatives/${work.initiative}`, { ownerUserId: con }),
          post('ada', streams, { name: 'x', ownerUserId: con }),
          patch('ada', `${streams}/${work.stream}`, { ownerUserId: con }),
          post('ada', `${streams}/${work.stream}/checkpoints`, {
            title: 'x',
            assigneeUserIds: [con],
          }),
          patch('ada', `/checkpoints/${work.checkpoint}`, {
            assigneeUserIds: [con],
          }),
          post('ada', `/checkpoints/${work.checkpoint}/readiness-checks`, {
            title: 'x',
            ownerUserId: con,
          }),
          patch('ada', `/readiness-checks/${work.check}`, { ownerUserId: con }),
          post('ada', `/initiatives/${work.initiative}/decisions`, {
            title: 'x',
            ownerUserId: con,
          }),
          patch('ada', `/decisions/${work.decision}`, { ownerUserId: con }),
        ].map(counted);
        // These open finished work again, which must not miss a removal.
        const commands = [
          post('ada', `/checkpoints/${work.doneCheckpoint}/reopen`),
          post('ada', `/readiness-checks/${work.doneCheck}/reset`),
          post('ada', `/decisions/${work.doneDecision}/reopen`),
        ].map(counted);

        await delay(700);
        expect(answered).toBe(0);
        expect(await someoneWaits()).toBeGreaterThan(0);
        await client.query('commit');

        for (const refused of await Promise.all(requests)) {
          expect(refused.statusCode, refused.body).toBe(400);
          expect(refused.body).toContain('not_active_member');
        }

        for (const opened of await Promise.all(commands)) {
          expect(opened.statusCode, opened.body).toBe(200);
        }
      } finally {
        client.release();
      }
    });

    it('waits for an assignment in progress, and then takes it off too', async () => {
      const work = await workOf('vic');
      const client = await world.database.owner.pool.connect();

      try {
        await client.query('begin');
        await client.query(
          'select pg_advisory_xact_lock_shared(hashtextextended($1, 0))',
          [`members:${world.acme.id}`],
        );
        await client.query(
          `insert into checkpoint_assignees
             (organization_id, checkpoint_id, membership_id)
           select organization_id, $2, id from memberships
           where organization_id = $1 and user_id = $3`,
          [world.acme.id, work.checkpoint, id('con')],
        );

        let answered = false;
        const removal = remove('ada', 'con').then(
          (response) => ((answered = true), response),
        );

        await delay(500);
        expect(answered).toBe(false);
        await client.query('commit');
        expect((await removal).statusCode).toBe(204);
        expect((await named(work)).checkpoint).not.toContain(id('con'));
      } finally {
        client.release();
      }
    });
  });

  it('tells the open page of a removed member that it is gone', async () => {
    const stream = get('con', '/changes');
    await delay(300);
    expect((await remove('ada', 'con')).statusCode).toBe(204);
    const ended = Date.now();
    const { body } = await stream;

    expect(body).toContain('event: gone\ndata: 1\n\n');
    // Within an interval or two, not at the end of the stream's life.
    expect(Date.now() - ended).toBeLessThan(2000);
  });
});
