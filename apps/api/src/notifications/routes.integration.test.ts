import {
  notificationPageSchema,
  notificationPreferencesResponseSchema,
} from '@relaygrid/contracts';
import {
  createNotificationRepository,
  type NotificationRepository,
} from '@relaygrid/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from '../testing/tenant-harness.js';

/**
 * The inbox over real rows: ada (owner) does things, con (contributor) is told.
 * Notifications are written by the repository the worker uses.
 */
describe('notification routes', () => {
  let world: TenantWorld;
  let notifications: NotificationRepository;
  let org: string;
  let initiativeId: string;
  let workstreamId: string;
  let checkpointId: string;
  let decisionId: string;
  let position = 1000;

  async function make(url: string, payload: object) {
    const response = await world.request('ada', {
      method: 'POST',
      url: `${org}/${url}`,
      payload: payload as Record<string, unknown>,
    });

    expect(response.statusCode).toBe(201);
    return Object.values(response.json() as Record<string, { id: string }>)[0]!
      .id;
  }

  /** Delivers one event to whoever the audiences name. */
  const tell = (
    ...audiences: Parameters<NotificationRepository['notify']>[1]
  ) =>
    notifications.notify(
      {
        id: (position += 1),
        organizationId: world.acme.id,
        actorUserId: world.user('ada').id,
        type: 'checkpoint.updated',
      },
      audiences,
    );
  const aboutCheckpoint = () => tell({ kind: 'assignees', checkpointId });
  const aboutDecision = (deleted = false) =>
    tell({ kind: 'owner', record: 'decision', id: decisionId, deleted });

  async function inbox(as = 'con', query = '') {
    const response = await world.request(as, {
      url: `${org}/notifications${query}`,
    });

    expect(response.statusCode).toBe(200);
    return notificationPageSchema.parse(response.json());
  }

  async function post(as: string, url: string, payload: object = {}) {
    const response = await world.request(as, {
      method: 'POST',
      url: `${org}/${url}`,
      payload: payload as Record<string, unknown>,
    });

    return response.statusCode;
  }

  async function choose(as: string, changes?: object) {
    const response = await world.request(as, {
      url: `${org}/notification-preferences`,
      ...(changes
        ? { method: 'PATCH', payload: changes as Record<string, unknown> }
        : {}),
    });

    expect(response.statusCode).toBe(200);
    return notificationPreferencesResponseSchema.parse(response.json())
      .preferences;
  }

  beforeAll(async () => {
    world = await createTenantWorld();
    notifications = createNotificationRepository(world.database.runtime.db);
    org = `/v1/orgs/${world.acme.slug}`;
    initiativeId = await make('initiatives', { name: 'Launch' });
    workstreamId = await make(`initiatives/${initiativeId}/workstreams`, {
      name: 'Build',
    });
    checkpointId = await make(
      `initiatives/${initiativeId}/workstreams/${workstreamId}/checkpoints`,
      { title: 'Test login', assigneeUserIds: [world.user('con').id] },
    );
    decisionId = await make(`initiatives/${initiativeId}/decisions`, {
      title: 'Ship it',
      ownerUserId: world.user('con').id,
    });
  });

  afterAll(async () => {
    await world?.close();
  });

  beforeEach(async () => {
    await world.database.owner.pool.query(
      'delete from notification_deliveries',
    );
    await world.database.owner.pool.query(
      'delete from notification_preferences',
    );
  });

  it('lists a member’s own, newest first, with where each thing is', async () => {
    await aboutCheckpoint();
    await aboutDecision();

    const page = await inbox();

    expect(page.unread).toBe(2);
    expect(page.items.map((item) => [item.reason, item.subject])).toEqual([
      [
        'owner',
        {
          kind: 'decision',
          id: decisionId,
          title: 'Ship it',
          place: { initiativeId, workstreamId: null, checkpointId: null },
        },
      ],
      [
        'assigned',
        {
          kind: 'checkpoint',
          id: checkpointId,
          title: 'Test login',
          place: { initiativeId, workstreamId, checkpointId },
        },
      ],
    ]);
    // Not even an owner of the organization reads another's.
    expect(await inbox('ada')).toMatchObject({ items: [], unread: 0 });
  });

  it('still shows the notice, and opens the record, to someone taken off it', async () => {
    const url = `${org}/checkpoints/${checkpointId}`;
    const assign = (userIds: string[]) =>
      world.request('ada', {
        method: 'PATCH',
        url,
        payload: { assigneeUserIds: userIds },
      });
    expect((await assign([])).statusCode).toBe(200);
    const { rows } = await world.database.owner.pool.query<{ id: string }>(
      `select id from activity_events where subject_id = $1
       order by created_at desc limit 1`,
      [checkpointId],
    );

    await tell({ kind: 'unassigned', checkpointId, activityId: rows[0]!.id });

    expect((await inbox()).items).toMatchObject([
      {
        reason: 'unassigned',
        subject: {
          title: 'Test login',
          place: { initiativeId, workstreamId, checkpointId },
        },
      },
    ]);
    expect((await world.request('con', { url })).statusCode).toBe(200);
    // Put back, for the tests that follow.
    expect((await assign([world.user('con').id])).statusCode).toBe(200);
  });

  it('pages without repeats, counting every unread one', async () => {
    await aboutCheckpoint();
    await aboutDecision();
    await aboutCheckpoint();

    const first = await inbox('con', '?limit=2');
    const second = await inbox('con', `?limit=2&cursor=${first.nextCursor}`);

    expect([first.items.length, second.items.length]).toEqual([2, 1]);
    expect(second).toMatchObject({ nextCursor: null, unread: 3 });
    expect(second.readAllMarker).toBe(first.readAllMarker);
    expect(
      new Set([...first.items, ...second.items].map(({ id }) => id)).size,
    ).toBe(3);
  });

  it('marks one read for its member only, keeping the first time', async () => {
    await aboutCheckpoint();
    const [item] = (await inbox()).items;
    const url = `notifications/${item!.id}/read`;

    expect(await post('ada', url)).toBe(404);
    expect((await inbox()).unread).toBe(1);

    expect(await post('con', url)).toBe(204);
    const { readAt } = (await inbox()).items[0]!;
    expect(await post('con', url)).toBe(204);

    expect((await inbox()).items[0]!.readAt).toBe(readAt);
    expect((await inbox()).unread).toBe(0);
  });

  it('marks all read only up to what the member saw', async () => {
    await aboutCheckpoint();
    const seen = await inbox();
    await aboutDecision();

    expect(
      await post('con', 'notifications/read-all', { upTo: seen.readAllMarker }),
    ).toBe(204);

    expect((await inbox()).items.map(({ readAt }) => readAt !== null)).toEqual([
      false,
      true,
    ]);
  });

  it('puts a late delivery of an earlier event on top, still unread', async () => {
    await aboutCheckpoint();
    const seen = await inbox();
    // An event from before the one seen, delivered after it: a retry.
    await notifications.notify(
      {
        id: 1,
        organizationId: world.acme.id,
        actorUserId: world.user('ada').id,
        type: 'checkpoint.created',
      },
      [{ kind: 'assignees', checkpointId }],
    );

    await post('con', 'notifications/read-all', { upTo: seen.readAllMarker });

    expect(
      (await inbox()).items.map((item) => [
        item.eventType,
        item.readAt === null,
      ]),
    ).toEqual([
      ['checkpoint.created', true],
      ['checkpoint.updated', false],
    ]);
  });

  it('refuses a cursor or a marker that is not one of its own', async () => {
    await aboutCheckpoint();
    const { readAllMarker } = await inbox();

    for (const key of [1.5, 1e30, 'x']) {
      const cursor = Buffer.from(JSON.stringify([key])).toString('base64url');
      const response = await world.request('con', {
        url: `${org}/notifications?cursor=${cursor}`,
      });

      expect(response.statusCode).toBe(400);
    }

    expect(
      await post('ada', 'notifications/read-all', { upTo: readAllMarker }),
    ).toBe(404);
    expect((await inbox()).unread).toBe(1);
  });

  it('leaves out what a member turned off, and nobody else’s', async () => {
    expect(await choose('con')).toEqual({
      assigned: true,
      owner: true,
      blockerFinished: true,
      email: false,
    });
    expect(await choose('con', { owner: false })).toEqual({
      assigned: true,
      owner: false,
      blockerFinished: true,
      email: false,
    });
    expect(await choose('con', { blockerFinished: false })).toMatchObject({
      owner: false,
      blockerFinished: false,
    });
    expect(await choose('con', { email: true })).toMatchObject({ email: true });
    expect(await choose('ada')).toMatchObject({ owner: true, email: false });

    await aboutDecision();
    await aboutCheckpoint();
    // Another reason still applies when the first one is turned off.
    await tell(
      { kind: 'owner', record: 'decision', id: decisionId },
      { kind: 'assignees', checkpointId },
    );

    expect((await inbox()).items.map(({ reason }) => reason)).toEqual([
      'assigned',
      'assigned',
    ]);
  });

  it('keeps the name of a deleted record, without a place to go', async () => {
    await aboutDecision();
    const removed = await world.request('ada', {
      method: 'DELETE',
      url: `${org}/decisions/${decisionId}`,
    });
    expect(removed.statusCode).toBe(204);

    expect((await inbox()).items[0]!.subject).toMatchObject({
      title: 'Ship it',
      place: null,
    });
  });
});
