import {
  nextActionGroups,
  nextActionsResponseSchema,
} from '@relaygrid/contracts';
import { nextActionGroups as ruleGroups } from '@relaygrid/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from '../testing/tenant-harness.js';

describe('next actions (real database, real routes)', () => {
  let world: TenantWorld;
  const ids: Record<string, string> = {};
  const org = '/v1/orgs/acme';

  async function create(key: string, url: string, payload: object) {
    const response = await world.request('ada', {
      method: 'POST',
      url,
      payload: { ...payload },
    });

    expect(response.statusCode, response.body).toBeLessThan(300);
    ids[key] = Object.values(
      response.json() as Record<string, { id: string }>,
    )[0]!.id;
  }

  const queueOf = async (who: string) => {
    const response = await world.request(who, { url: `${org}/next-actions` });

    expect(response.statusCode).toBe(200);

    return nextActionsResponseSchema.parse(response.json()).nextActions;
  };

  const rows = async (who: string) =>
    (await queueOf(who)).items.map(
      (item) => `${item.kind} ${item.title} ${item.group}`,
    );

  beforeAll(async () => {
    world = await createTenantWorld();
    const con = world.user('con').id;
    const oli = world.user('oli').id;

    await create('launch', `${org}/initiatives`, { name: 'Launch' });
    await create('shelved', `${org}/initiatives`, { name: 'Shelved' });

    for (const [key, initiative] of [
      ['yard', 'launch'],
      ['old', 'shelved'],
    ] as const) {
      await create(key, `${org}/initiatives/${ids[initiative]}/workstreams`, {
        name: key,
      });
    }

    const checkpoint = (title: string, key: 'yard' | 'old', more: object) =>
      create(
        title,
        `${org}/initiatives/${ids[key === 'yard' ? 'launch' : 'shelved']}/workstreams/${ids[key]}/checkpoints`,
        { title, ...more },
      );

    await checkpoint('Build', 'yard', { assigneeUserIds: [oli] });
    await checkpoint('Test', 'yard', {
      assigneeUserIds: [con],
      dueDate: '2020-01-01',
    });
    await checkpoint('Ship', 'yard', { assigneeUserIds: [con] });
    await checkpoint('Gone', 'old', { assigneeUserIds: [con] });
    await create('edge', `${org}/dependencies`, {
      fromCheckpointId: ids['Build'],
      toCheckpointId: ids['Ship'],
    });

    for (const [title, on, owner] of [
      ['Smoke', 'Build', con],
      ['Passed', 'Build', con],
      ['Audit', 'Build', oli],
    ] as const) {
      await create(title, `${org}/checkpoints/${ids[on]}/readiness-checks`, {
        title,
        ownerUserId: owner,
      });
    }

    await create('passed', `${org}/readiness-checks/${ids['Passed']}/pass`, {
      testedVersion: '1',
    });
    await create('choice', `${org}/initiatives/${ids['launch']}/decisions`, {
      title: 'Choose a carrier',
      ownerUserId: con,
    });

    const cancelled = await world.request('ada', {
      method: 'PATCH',
      url: `${org}/initiatives/${ids['shelved']}`,
      payload: { status: 'cancelled' },
    });
    expect(cancelled.statusCode).toBe(200);
  });

  afterAll(async () => {
    await world?.close();
  });

  it('gives a member their own open work, in order, with why', async () => {
    expect(await rows('con')).toEqual([
      'checkpoint Test attention',
      'decision Choose a carrier ready',
      'readiness_check Smoke ready',
      'checkpoint Ship waiting',
    ]);

    const { items, moreItems } = await queueOf('con');

    expect(moreItems).toBe(0);
    expect(items[3]).toMatchObject({
      id: ids['Ship'],
      because: 'assigned_to_you',
      initiative: { id: ids['launch'], name: 'Launch' },
      checkpoint: { id: ids['Ship'], workstreamId: ids['yard'] },
      reasons: [
        {
          code: 'blocker_unfinished',
          record: { id: ids['Build'], title: 'Build' },
        },
      ],
      moreReasons: 0,
    });
  });

  it('never gives anyone, owner included, another member’s work', async () => {
    expect(await rows('oli')).toEqual([
      'readiness_check Audit ready',
      'checkpoint Build ready',
    ]);
    expect(await rows('ada')).toEqual([]);
    expect(await rows('vic')).toEqual([]);
    // Nothing in the address names another member.
    const asked = await world.request('vic', {
      url: `${org}/next-actions?userId=${world.user('con').id}`,
    });
    expect(
      nextActionsResponseSchema.parse(asked.json()).nextActions.items,
    ).toEqual([]);
  });

  it('keeps one organization’s work out of another’s queue', async () => {
    const response = await world.request('dual', {
      url: '/v1/orgs/bolt/next-actions',
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain('Launch');
  });

  it('answers with the groups the rules use', () => {
    expect(nextActionGroups).toEqual(ruleGroups);
  });
});
