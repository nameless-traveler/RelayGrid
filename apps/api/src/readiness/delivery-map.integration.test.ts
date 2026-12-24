import {
  deliveryMapResponseSchema,
  maxMapBlockers,
  maxMapCheckpoints,
} from '@relaygrid/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from '../testing/tenant-harness.js';

describe('the delivery map (real database, real routes)', () => {
  let world: TenantWorld;
  let initiativeId: string;
  let otherId: string;
  /** Workstream and checkpoint ids by name. */
  const ids: Record<string, string> = {};
  const org = '/v1/orgs/acme';
  const past = '2020-01-01';
  const future = '2100-01-01';

  async function create(key: string, url: string, payload: object) {
    const response = await world.request('ada', {
      method: 'POST',
      url,
      payload: { ...payload },
    });

    expect(response.statusCode).toBeLessThan(300);

    return Object.values(response.json() as Record<string, { id: string }>)[0]![
      'id'
    ] satisfies string;
  }

  const mapOf = async (as = 'ada', id = initiativeId) => {
    const response = await world.request(as, {
      url: `${org}/initiatives/${id}/map`,
    });

    expect(response.statusCode).toBe(200);

    return deliveryMapResponseSchema.parse(response.json()).map;
  };

  beforeAll(async () => {
    world = await createTenantWorld();
    initiativeId = await create('initiative', `${org}/initiatives`, {
      name: 'Launch',
      dueDate: future,
    });
    otherId = await create('other', `${org}/initiatives`, { name: 'Supply' });

    for (const [key, initiative, checkpoints] of [
      ['Yard', initiativeId, ['Gate', 'Customs', 'Done']],
      ['Office', initiativeId, ['Paperwork']],
      ['Idle', initiativeId, []],
      ['Vendors', otherId, ['Parts']],
    ] as const) {
      const workstreams = `${org}/initiatives/${initiative}/workstreams`;
      ids[key] = await create(key, workstreams, { name: key });

      for (const title of checkpoints) {
        ids[title] = await create(
          title,
          `${workstreams}/${ids[key]}/checkpoints`,
          {
            title,
            ...(title === 'Customs' ? { dueDate: past } : {}),
            ...(title === 'Paperwork' ? { dueDate: future } : {}),
            ...(title === 'Gate'
              ? {
                  assigneeUserIds: [world.user('con').id, world.user('oli').id],
                }
              : {}),
          },
        );
      }
    }

    await create('done', `${org}/checkpoints/${ids['Done']}/complete`, {});

    // Gate waits for one of another initiative and for a finished one.
    for (const from of ['Parts', 'Done']) {
      await create('edge', `${org}/dependencies`, {
        fromCheckpointId: ids[from],
        toCheckpointId: ids['Gate'],
      });
    }
  });

  afterAll(async () => {
    await world?.close();
  });

  it('lists the checkpoints most severe first, with what each depends on', async () => {
    const map = await mapOf();

    expect(map.initiative).toEqual({
      id: initiativeId,
      name: 'Launch',
      status: 'planned',
      dueDate: future,
    });
    expect(map.checkpoints.map((item) => [item.title, item.level])).toEqual([
      ['Gate', 'blocked'],
      ['Customs', 'at_risk'],
      ['Paperwork', 'on_track'],
      ['Done', 'closed'],
    ]);
    // Only the workstreams that hold a listed checkpoint, by name.
    expect(map.workstreams.map((item) => item.name)).toEqual([
      'Office',
      'Yard',
    ]);
    expect(map.checkpoints[0]!.blockers).toEqual([
      {
        id: ids['Parts'],
        title: 'Parts',
        status: 'not_started',
        workstreamId: ids['Vendors'],
        initiativeId: otherId,
      },
      {
        id: ids['Done'],
        title: 'Done',
        status: 'completed',
        workstreamId: ids['Yard'],
        initiativeId,
      },
    ]);
    expect(map.checkpoints[3]!.completedAt).not.toBeNull();
    expect(map.moreCheckpoints).toBe(0);
  });

  it('shows an assignee to contributors and viewers only when it is themselves', async () => {
    const con = world.user('con').id;
    const oli = world.user('oli').id;

    for (const [as, expected] of [
      ['ada', [con, oli].sort()],
      ['oli', [con, oli].sort()],
      ['con', [con]],
      ['vic', []],
    ] as const) {
      const map = await mapOf(as);

      expect(map.checkpoints[0]!.assigneeUserIds).toEqual(expected);

      if (as === 'vic') {
        expect(JSON.stringify(map)).not.toContain(oli);
        expect(JSON.stringify(map)).not.toContain(con);
      }
    }
  });

  it("answers 404 for another organization's initiative", async () => {
    const response = await world.request('bob', {
      url: `/v1/orgs/bolt/initiatives/${initiativeId}/map`,
    });

    expect(response.statusCode).toBe(404);
  });

  it('cuts a large map and says how much it left out, keeping the severe ones', async () => {
    const insert = (title: string, howMany: number) =>
      world.database.owner.pool.query(
        `insert into checkpoints (organization_id, workstream_id, title)
         select $1, $2, $3 || ' ' || lpad(n::text, 4, '0')
           from generate_series(1, $4::int) as n
         returning id`,
        [world.acme.id, ids['Yard'], title, howMany],
      );
    const bulk = await insert('Bulk', maxMapCheckpoints);
    await world.database.owner.pool.query(
      `insert into dependency_edges
         (organization_id, from_checkpoint_id, to_checkpoint_id)
       select $1, id, $2 from unnest($3::uuid[]) as id`,
      [
        world.acme.id,
        ids['Paperwork'],
        bulk.rows
          .slice(0, maxMapBlockers + 1)
          .map((row) => (row as { id: string }).id),
      ],
    );

    const map = await mapOf();

    expect(map.checkpoints).toHaveLength(maxMapCheckpoints);
    expect(map.moreCheckpoints).toBe(4);
    expect(map.checkpoints.slice(0, 3).map((item) => item.title)).toEqual([
      'Paperwork',
      'Gate',
      'Customs',
    ]);
    expect(map.checkpoints[0]!.blockers).toHaveLength(maxMapBlockers);
    expect(map.checkpoints[0]!.moreBlockers).toBe(1);
    // The closed one is what goes first.
    expect(map.checkpoints.map((item) => item.title)).not.toContain('Done');
  });
});
