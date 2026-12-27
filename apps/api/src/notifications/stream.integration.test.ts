import { setTimeout as delay } from 'node:timers/promises';

import { emailRequested } from '@relaygrid/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from '../testing/tenant-harness.js';

describe('the change stream', () => {
  let world: TenantWorld;
  let org: string;

  beforeAll(async () => {
    world = await createTenantWorld({
      changeStream: { intervalMs: 50, lifetimeMs: 600 },
    });
    org = `/v1/orgs/${world.acme.slug}`;
  });

  afterAll(async () => {
    await world.close();
  });

  const watch = async (as: string) => {
    const response = await world.request(as, { url: `${org}/changes` });
    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.headers['cache-control']).toContain('no-transform');

    return [...response.body.matchAll(/^data: (.*)$/gm)].map((line) => line[1]);
  };
  const create = (name: string) =>
    world.request('ada', {
      method: 'POST',
      url: `${org}/initiatives`,
      payload: { name },
    });

  it('says so when something changes, and only then', async () => {
    const quiet = await watch('con');
    expect(quiet).toHaveLength(1);
    // The same from one connection to the next, so a gap is noticed by it.
    expect(await watch('con')).toEqual(quiet);

    const watching = watch('con');
    await delay(150);
    expect((await create('Launch')).statusCode).toBe(201);
    const [before, after, ...more] = await watching;

    expect(before).toBe(quiet[0]);
    expect(after).not.toBe(before);
    expect(more).toEqual([]);
    expect(await watch('con')).toEqual([after]);
    // Not comparable between members.
    expect(await watch('vic')).not.toEqual([after]);
  });

  // Or a member could tell that someone else is being emailed.
  it('does not move for the events that ask for an email', async () => {
    const before = await watch('con');

    await world.database.owner.pool.query(
      `insert into outbox_events (organization_id, type, payload)
       values ($1, $2, '{}')`,
      [world.acme.id, emailRequested],
    );

    expect(await watch('con')).toEqual(before);
  });
});
