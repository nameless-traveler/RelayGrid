import {
  checkpointReadinessResponseSchema,
  initiativeReadinessResponseSchema,
  readinessLevels,
  reasonCodes,
} from '@relaygrid/contracts';
import { reasonCodes as ruleCodes } from '@relaygrid/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from '../testing/tenant-harness.js';

const past = '2020-01-01';
const future = '2099-01-01';
const org = '/v1/orgs/acme';

describe('readiness summaries (real database, real routes)', () => {
  let world: TenantWorld;
  let initiativeId: string;
  const ids: Record<string, string> = {};

  /** Creates a record as Acme's owner and remembers its id under `name`. */
  async function create(
    name: string,
    url: string,
    payload: Record<string, unknown>,
  ) {
    const response = await world.request('ada', {
      method: 'POST',
      url,
      payload,
    });

    expect(response.statusCode).toBe(201);
    const [record] = Object.values(
      response.json() as Record<string, { id: string }>,
    );

    return (ids[name] = record!.id);
  }

  const command = async (path: string) => {
    const response = await world.request('ada', {
      method: 'POST',
      url: `${org}/${path}`,
      // A pass or a fail says which version; the other commands ignore it.
      ...(/\/(pass|fail)$/.test(path)
        ? { payload: { testedVersion: 'build-1' } }
        : {}),
    });

    expect(response.statusCode).toBe(200);
  };

  beforeAll(async () => {
    world = await createTenantWorld();
    initiativeId = await create('initiative', `${org}/initiatives`, {
      name: 'Launch',
      dueDate: future,
    });
    const workstreams = `${org}/initiatives/${initiativeId}/workstreams`;
    const owner = world.user('oli').id;

    // Two workstreams: a summary covers the whole initiative.
    for (const [stream, titles] of [
      ['Yard', ['Gate', 'Customs']],
      ['Office', ['Paperwork']],
    ] as const) {
      const streamId = await create(stream, workstreams, { name: stream });

      for (const title of titles) {
        await create(title, `${workstreams}/${streamId}/checkpoints`, {
          title,
          ...(title === 'Customs' ? { dueDate: past } : {}),
          assigneeUserIds: [owner],
        });
      }
    }

    const checksOf = (checkpoint: string) =>
      `${org}/checkpoints/${ids[checkpoint]}/readiness-checks`;
    await create('failed', checksOf('Gate'), {
      title: 'Barrier works',
      ownerUserId: owner,
    });
    await command(`readiness-checks/${ids['failed']}/fail`);
    await create('pending', checksOf('Customs'), { title: 'Forms signed' });
    await create('dependency', `${org}/dependencies`, {
      fromCheckpointId: ids['Paperwork'],
      toCheckpointId: ids['Customs'],
    });
    await create('decision', `${org}/initiatives/${initiativeId}/decisions`, {
      title: 'Which carrier?',
      ownerUserId: owner,
      dueDate: past,
    });

    // A second initiative with trouble of its own, which the first one's
    // summary must not include.
    const other = `${org}/initiatives/${await create('other', `${org}/initiatives`, { name: 'Other' })}`;
    const otherStreams = `${other}/workstreams`;
    const otherStream = await create('otherStream', otherStreams, {
      name: 'Dock',
    });
    await create(
      'otherCheckpoint',
      `${otherStreams}/${otherStream}/checkpoints`,
      { title: 'Elsewhere', dueDate: past },
    );
    await create('otherDecision', `${other}/decisions`, {
      title: 'Elsewhere too',
      dueDate: past,
    });
  });

  afterAll(async () => {
    await world?.close();
  });

  const get = async (path: string, as = 'ada') => {
    const response = await world.request(as, { url: `${org}/${path}` });

    expect(response.statusCode).toBe(200);

    return response;
  };

  const brief = (reasons: { code: string; record: { id: string } }[]) =>
    reasons.map((reason) => [reason.code, reason.record.id]);

  it('uses the same codes as the rules', () => {
    expect(reasonCodes).toEqual(ruleCodes);
    expect(readinessLevels).toHaveLength(4);
  });

  it('names the records behind a checkpoint', async () => {
    const response = await get(`checkpoints/${ids['Customs']}/readiness`);
    const { readiness } = checkpointReadinessResponseSchema.parse(
      response.json(),
    );

    expect(readiness.level).toBe('blocked');
    expect(readiness.checks).toEqual({ passed: 0, failed: 0, pending: 1 });
    expect(brief(readiness.reasons)).toEqual([
      ['blocker_unfinished', ids['Paperwork']],
      ['checkpoint_overdue', ids['Customs']],
      ['check_pending', ids['pending']],
    ]);
    expect(readiness.asOf).toBe(new Date().toISOString().slice(0, 10));
  });

  it('covers every workstream and the decisions of an initiative, naming no person', async () => {
    for (const as of ['ada', 'con', 'vic']) {
      const response = await get(`initiatives/${initiativeId}/readiness`, as);
      const { readiness } = initiativeReadinessResponseSchema.parse(
        response.json(),
      );

      expect(readiness.level).toBe('blocked');
      expect(readiness.checkpoints).toEqual({
        closed: 0,
        blocked: 2,
        at_risk: 0,
        on_track: 1,
      });
      expect(brief(readiness.reasons)).toEqual([
        ['check_failed', ids['failed']],
        ['blocker_unfinished', ids['Paperwork']],
        ['checkpoint_overdue', ids['Customs']],
        ['decision_overdue', ids['decision']],
        ['check_pending', ids['pending']],
      ]);
      expect(readiness.moreReasons).toBe(0);
      expect(response.body).not.toContain(world.user('oli').id);
    }
  });

  it('follows the records as they change, with nothing stored', async () => {
    await command(`readiness-checks/${ids['failed']}/pass`);
    await command(`checkpoints/${ids['Paperwork']}/start`);
    await command(`checkpoints/${ids['Paperwork']}/complete`);
    await command(`decisions/${ids['decision']}/decide`);

    const { readiness } = initiativeReadinessResponseSchema.parse(
      (await get(`initiatives/${initiativeId}/readiness`)).json(),
    );

    expect(readiness.level).toBe('at_risk');
    expect(readiness.checkpoints).toEqual({
      closed: 1,
      blocked: 0,
      at_risk: 1,
      on_track: 1,
    });
    expect(brief(readiness.reasons)).toEqual([
      ['checkpoint_overdue', ids['Customs']],
      ['check_pending', ids['pending']],
    ]);
  });

  it('lists at most 100 reasons and counts the rest', async () => {
    await world.database.owner.pool.query(
      `insert into readiness_checks (organization_id, checkpoint_id, title, outcome)
       select $1, $2, 'Bulk ' || n, 'failed' from generate_series(1, 101) as n`,
      [world.acme.id, ids['Gate']],
    );

    const { readiness } = checkpointReadinessResponseSchema.parse(
      (await get(`checkpoints/${ids['Gate']}/readiness`)).json(),
    );

    expect(readiness.reasons).toHaveLength(100);
    expect(readiness.moreReasons).toBe(1);
    expect(readiness.checks.failed).toBe(101);
  });

  it("answers 404 for another organization's checkpoint or initiative", async () => {
    for (const path of [
      `checkpoints/${ids['Gate']}/readiness`,
      `initiatives/${initiativeId}/readiness`,
    ]) {
      const response = await world.request('bob', {
        url: `/v1/orgs/bolt/${path}`,
      });

      expect(response.statusCode).toBe(404);
    }
  });
});
