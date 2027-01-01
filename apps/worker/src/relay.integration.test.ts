import {
  createCheckpointRepository,
  createDecisionRepository,
  createDependencyRepository,
  createInitiativeRepository,
  createMemberRepository,
  createNotificationRepository,
  createOrganizationRepository,
  createOutboxRelay,
  createReadinessCheckRepository,
  createWorkstreamRepository,
  memberships,
  users,
  withContext,
  type NotificationRepository,
  type OutboxRelay,
  type SendReminder,
} from '@relaygrid/db';
import { createTestDatabase, type TestDatabase } from '@relaygrid/db/testing';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { drainOutbox } from './relay.js';

// Acme: ada (owner), cal and dee (contributors), gone (removed).
type Name = 'ada' | 'cal' | 'dee' | 'gone';

describe('the relay, from a saved change to a notification', () => {
  let database: TestDatabase;
  let relay: OutboxRelay;
  let notifications: NotificationRepository;
  const users_ = {} as Record<Name, string>;
  const membershipIds = {} as Record<Name, string>;
  let organizationId: string;
  let initiativeId: string;
  let workstreamId: string;

  const acting = (name: Name) => ({ userId: users_[name], organizationId });

  async function rows<Row>(text: string, params: unknown[] = []) {
    return (await database.owner.pool.query(text, params)).rows as Row[];
  }

  async function drain() {
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };

    await drainOutbox({ relay, notifications, logger });
    expect(logger.error).not.toHaveBeenCalled();
  }

  /** Who was told what since the last call, as "name reason event subject". */
  async function told() {
    await drain();
    const found = await rows<{
      membership_id: string;
      reason: string;
      event_type: string;
      subject_id: string;
    }>(
      'delete from notification_deliveries returning membership_id, reason, event_type, subject_id',
    );
    const nameOf = (id: string) =>
      Object.entries(membershipIds).find(([, one]) => one === id)![0];

    return found
      .map(
        (row) =>
          `${nameOf(row.membership_id)} ${row.reason} ${row.event_type} ${row.subject_id}`,
      )
      .sort();
  }

  async function checkpoint(by: Name, assignees: Name[]) {
    const result = await createCheckpointRepository(database.runtime.db).create(
      acting(by),
      initiativeId,
      workstreamId,
      {
        title: 'Step',
        assigneeUserIds: assignees.map((name) => users_[name]),
      },
    );

    if (!result.ok) throw new Error(result.reason);
    return result.checkpoint.id;
  }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_relay_it' });
    const { db } = database.runtime;
    relay = createOutboxRelay(database.relay.db);
    notifications = createNotificationRepository(db);

    for (const name of ['ada', 'cal', 'dee', 'gone'] as const) {
      const [user] = await db
        .insert(users)
        .values({ email: `${name}@example.com`, name })
        .returning();
      users_[name] = user!.id;
    }

    const acme = await createOrganizationRepository(db).create(users_.ada, {
      name: 'Acme',
      slug: 'acme',
    });
    organizationId = acme.ok ? acme.organization.id : '';
    await withContext(db, { organizationId }, (tx) =>
      tx.insert(memberships).values(
        (['cal', 'dee', 'gone'] as const).map((name) => ({
          organizationId,
          userId: users_[name],
          role: 'contributor' as const,
        })),
      ),
    );

    for (const row of await rows<{ id: string; user_id: string }>(
      'select id, user_id from memberships',
    )) {
      const name = (Object.keys(users_) as Name[]).find(
        (one) => users_[one] === row.user_id,
      )!;
      membershipIds[name] = row.id;
    }

    const initiative = await createInitiativeRepository(db).create(
      acting('ada'),
      { name: 'Launch' },
    );
    if (!initiative.ok) throw new Error('no initiative');
    initiativeId = initiative.initiative.id;
    const workstream = await createWorkstreamRepository(db).create(
      acting('ada'),
      initiativeId,
      { name: 'Build' },
    );
    if (!workstream.ok) throw new Error('no workstream');
    workstreamId = workstream.workstream.id;
  });

  afterAll(async () => {
    await database?.drop();
  });

  beforeEach(async () => {
    await told();
  });

  it('tells the assignees of a changed checkpoint, but not whoever changed it', async () => {
    const id = await checkpoint('cal', ['cal', 'dee']);

    expect(await told()).toEqual([`dee assigned checkpoint.created ${id}`]);
  });

  it('tells those waiting when their blocker is finished, also its own assignee', async () => {
    const blocker = await checkpoint('ada', ['dee']);
    const waiting = await checkpoint('ada', ['dee']);
    await createDependencyRepository(database.runtime.db).add(acting('ada'), {
      fromCheckpointId: blocker,
      toCheckpointId: waiting,
    });

    expect(await told()).toEqual(
      [
        `dee assigned checkpoint.created ${blocker}`,
        `dee assigned checkpoint.created ${waiting}`,
        `dee assigned dependency.added ${waiting}`,
      ].sort(),
    );

    await createCheckpointRepository(database.runtime.db).command(
      acting('ada'),
      blocker,
      'complete',
    );

    expect(await told()).toEqual([
      `dee blocker_finished checkpoint.completed ${waiting}`,
    ]);
  });

  it('tells the owner of a check or a decision, also when it is deleted', async () => {
    const id = await checkpoint('ada', []);
    const checks = createReadinessCheckRepository(database.runtime.db);
    const decisions = createDecisionRepository(database.runtime.db);
    const check = await checks.create(acting('ada'), id, {
      title: 'Test it',
      ownerUserId: users_.dee,
    });
    const decision = await decisions.create(acting('ada'), initiativeId, {
      title: 'Go or not',
      ownerUserId: users_.cal,
    });
    if (!check.ok || !decision.ok) throw new Error('not created');

    expect(await told()).toEqual(
      [
        `cal owner decision.created ${decision.record.id}`,
        `dee owner readiness_check.created ${check.record.id}`,
      ].sort(),
    );

    await checks.update(acting('ada'), check.record.id, {
      ownerUserId: users_.cal,
    });
    await checks.update(acting('ada'), check.record.id, { title: 'Test all' });

    expect(await told()).toEqual(
      [
        `cal owner readiness_check.updated ${check.record.id}`,
        `cal owner readiness_check.updated ${check.record.id}`,
        `dee no_longer_owner readiness_check.updated ${check.record.id}`,
      ].sort(),
    );

    await checks.remove(acting('ada'), check.record.id);
    await decisions.remove(acting('ada'), decision.record.id);

    expect(await told()).toEqual(
      [
        `cal owner decision.deleted ${decision.record.id}`,
        `cal owner readiness_check.deleted ${check.record.id}`,
      ].sort(),
    );
  });

  it('tells nobody who has left, and repeats nothing when an event comes again', async () => {
    const id = await checkpoint('ada', ['dee', 'gone']);
    await rows('update memberships set removed_at = now() where id = $1', [
      membershipIds.gone,
    ]);
    await drain();
    // The same event again, as after a crash before it was marked.
    await rows(
      "update outbox_events set delivered_at = null where payload->>'checkpointId' = $1",
      [id],
    );
    await drain();

    expect(await told()).toEqual([`dee assigned checkpoint.created ${id}`]);
  });

  describe('work taken from a member', () => {
    const checkpoints = () => createCheckpointRepository(database.runtime.db);
    const checks = () => createReadinessCheckRepository(database.runtime.db);
    const decisions = () => createDecisionRepository(database.runtime.db);

    const assign = (id: string, names: Name[], by: Name = 'ada') =>
      checkpoints().update(acting(by), id, {
        assigneeUserIds: names.map((name) => users_[name]),
      });
    const waitsOn = (blocker: string, waiting: string) =>
      createDependencyRepository(database.runtime.db).add(acting('ada'), {
        fromCheckpointId: blocker,
        toCheckpointId: waiting,
      });

    async function check(checkpointId: string, owner: Name) {
      const made = await checks().create(acting('ada'), checkpointId, {
        title: 'Test it',
        ownerUserId: users_[owner],
      });
      if (!made.ok) throw new Error(made.reason);
      return made.record.id;
    }

    async function decision(owner: Name) {
      const made = await decisions().create(acting('ada'), initiativeId, {
        title: 'Go or not',
        ownerUserId: users_[owner],
      });
      if (!made.ok) throw new Error(made.reason);
      return made.record.id;
    }

    /** Everyone is a member again, and has chosen nothing. */
    async function restore() {
      await rows('delete from notification_preferences');
      await rows('update memberships set removed_at = null, role = $1', [
        'contributor',
      ]);
      await rows("update memberships set role = 'owner' where id = $1", [
        membershipIds.ada,
      ]);
    }

    beforeEach(restore);
    afterAll(restore);

    it('tells whoever is taken off a checkpoint, and not who stays or who did it', async () => {
      const id = await checkpoint('ada', ['ada', 'cal', 'dee']);
      await told();

      await assign(id, ['dee']);

      expect(await told()).toEqual(
        [
          `cal unassigned checkpoint.updated ${id}`,
          `dee assigned checkpoint.updated ${id}`,
        ].sort(),
      );
    });

    it('tells the previous owner of a check or a decision, handed on or cleared', async () => {
      const point = await checkpoint('ada', []);
      const checkId = await check(point, 'cal');
      const decisionId = await decision('cal');
      await told();

      await checks().update(acting('ada'), checkId, {
        ownerUserId: users_.dee,
      });
      await decisions().update(acting('ada'), decisionId, {
        ownerUserId: null,
      });

      expect(await told()).toEqual(
        [
          `cal no_longer_owner decision.updated ${decisionId}`,
          `cal no_longer_owner readiness_check.updated ${checkId}`,
          `dee owner readiness_check.updated ${checkId}`,
        ].sort(),
      );

      // Nothing to lose: it had no owner, and giving it one takes it from no one.
      await decisions().update(acting('ada'), decisionId, {
        ownerUserId: users_.dee,
      });

      expect(await told()).toEqual([
        `dee owner decision.updated ${decisionId}`,
      ]);
    });

    it('tells someone who has the work again by then of the change, not of a loss', async () => {
      const id = await checkpoint('ada', ['cal']);
      const checkId = await check(id, 'cal');
      await told();

      await assign(id, []);
      await assign(id, ['cal']);
      await checks().update(acting('ada'), checkId, { ownerUserId: null });
      await checks().update(acting('ada'), checkId, {
        ownerUserId: users_.cal,
      });

      expect(await told()).toEqual(
        [
          `cal assigned checkpoint.updated ${id}`,
          `cal assigned checkpoint.updated ${id}`,
          `cal owner readiness_check.updated ${checkId}`,
          `cal owner readiness_check.updated ${checkId}`,
        ].sort(),
      );
    });

    it('names no loss for someone who had the check again when it was deleted', async () => {
      const checkId = await check(await checkpoint('ada', []), 'cal');
      await told();

      await checks().update(acting('ada'), checkId, {
        ownerUserId: users_.dee,
      });
      await checks().update(acting('ada'), checkId, {
        ownerUserId: users_.cal,
      });
      await checks().remove(acting('ada'), checkId);

      expect(await told()).toEqual(
        [
          `cal owner readiness_check.deleted ${checkId}`,
          `dee no_longer_owner readiness_check.updated ${checkId}`,
        ].sort(),
      );
    });

    it('still tells them when the check is deleted before the worker gets to it', async () => {
      const checkId = await check(await checkpoint('ada', []), 'cal');
      await told();

      await checks().update(acting('ada'), checkId, {
        ownerUserId: users_.dee,
      });
      await checks().remove(acting('ada'), checkId);

      expect(await told()).toContain(
        `cal no_longer_owner readiness_check.updated ${checkId}`,
      );
    });

    it('tells them whatever the record’s status', async () => {
      const id = await checkpoint('ada', ['cal']);
      const checkId = await check(id, 'cal');
      const decisionId = await decision('cal');
      await checks().command(acting('ada'), checkId, 'pass', {
        testedVersion: 'v1',
      });
      await decisions().command(acting('ada'), decisionId, 'decide');
      await checkpoints().command(acting('ada'), id, 'start');
      await checkpoints().command(acting('ada'), id, 'complete');
      await told();

      await assign(id, []);
      await checks().update(acting('ada'), checkId, { ownerUserId: null });
      await decisions().update(acting('ada'), decisionId, {
        ownerUserId: null,
      });

      expect(await told()).toEqual(
        [
          `cal no_longer_owner decision.updated ${decisionId}`,
          `cal no_longer_owner readiness_check.updated ${checkId}`,
          `cal unassigned checkpoint.updated ${id}`,
        ].sort(),
      );
    });

    it('tells those waiting when their blocker is cancelled, once each', async () => {
      const blocker = await checkpoint('ada', ['cal', 'dee']);
      const waiting = await checkpoint('ada', ['cal', 'gone']);
      const done = await checkpoint('ada', ['gone']);
      await waitsOn(blocker, waiting);
      await waitsOn(blocker, done);
      await checkpoints().command(acting('ada'), done, 'start');
      await checkpoints().command(acting('ada'), done, 'complete');
      await told();

      await checkpoints().command(acting('ada'), blocker, 'cancel');

      // cal is on both and keeps the notice about their own checkpoint; nobody
      // waits any more on a checkpoint that is finished.
      expect(await told()).toEqual(
        [
          `cal assigned checkpoint.cancelled ${blocker}`,
          `dee assigned checkpoint.cancelled ${blocker}`,
          `gone blocker_cancelled checkpoint.cancelled ${waiting}`,
        ].sort(),
      );
    });

    it('follows the three settings', async () => {
      const blocker = await checkpoint('ada', []);
      const waiting = await checkpoint('ada', ['cal']);
      await waitsOn(blocker, waiting);
      const checkId = await check(waiting, 'cal');
      await told();
      await rows(
        `insert into notification_preferences
           (organization_id, membership_id, assigned, owner, blocker_finished)
         values ($1, $2, false, false, false)`,
        [organizationId, membershipIds.cal],
      );

      await checkpoints().command(acting('ada'), blocker, 'cancel');
      // Delivered while they are still on the waiting checkpoint.
      expect(await told()).toEqual([]);
      await checks().update(acting('ada'), checkId, { ownerUserId: null });
      await assign(waiting, []);

      expect(await told()).toEqual([]);
    });

    it('falls back to the blocker notice for someone who turned the other off', async () => {
      const blocker = await checkpoint('ada', ['cal']);
      const waiting = await checkpoint('ada', ['cal']);
      await waitsOn(blocker, waiting);
      await told();
      await rows(
        `insert into notification_preferences (organization_id, membership_id, assigned)
         values ($1, $2, false)`,
        [organizationId, membershipIds.cal],
      );

      await checkpoints().command(acting('ada'), blocker, 'cancel');

      expect(await told()).toEqual([
        `cal blocker_cancelled checkpoint.cancelled ${waiting}`,
      ]);
    });

    it('never emails them, also with email on', async () => {
      const blocker = await checkpoint('ada', []);
      const waiting = await checkpoint('ada', ['dee']);
      await waitsOn(blocker, waiting);
      const checkId = await check(waiting, 'dee');
      await told();
      await rows(
        `insert into notification_preferences (organization_id, membership_id, email)
         values ($1, $2, true)`,
        [organizationId, membershipIds.dee],
      );
      const send = vi.fn().mockResolvedValue(undefined);
      const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
      const [{ now: began } = { now: new Date() }] = await rows<{ now: Date }>(
        'select clock_timestamp() as now',
      );
      const pass = () => drainOutbox({ relay, notifications, send, logger });

      await checkpoints().command(acting('ada'), blocker, 'cancel');
      // Delivered while they are still on the waiting checkpoint.
      await pass();
      await checks().update(acting('ada'), checkId, { ownerUserId: null });
      await assign(waiting, []);
      await pass();
      // Anything queued by the pass before would be sent by this one.
      await pass();

      expect(
        (
          await rows<{ reason: string }>(
            'delete from notification_deliveries returning reason',
          )
        )
          .map(({ reason }) => reason)
          .sort(),
      ).toEqual(['blocker_cancelled', 'no_longer_owner', 'unassigned']);
      expect(send).not.toHaveBeenCalled();
      // Nothing is even queued, to be sent or skipped later.
      expect(
        await rows(
          `select 1 from outbox_events where type = 'notification.email'
             and organization_id = $1 and created_at > $2`,
          [organizationId, began],
        ),
      ).toEqual([]);
    });

    it('tells nobody who has left the organization by then', async () => {
      const id = await checkpoint('ada', ['cal']);
      const checkId = await check(id, 'cal');
      await told();

      await assign(id, []);
      await checks().update(acting('ada'), checkId, { ownerUserId: null });
      await createMemberRepository(database.runtime.db).remove(
        acting('ada'),
        users_.cal,
      );

      expect(await told()).toEqual([]);
    });

    it('tells nobody when a member is removed or their role changes', async () => {
      const id = await checkpoint('ada', ['cal', 'dee']);
      await check(id, 'cal');
      await decision('cal');
      await told();
      const members = createMemberRepository(database.runtime.db);

      await members.changeRole(acting('ada'), users_.cal, 'viewer');
      await members.remove(acting('ada'), users_.cal);

      expect(await told()).toEqual([]);
    });
  });

  describe('email', () => {
    const logger = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() });
    // The first pass queues the emails; the second finds any left in the batch.
    const pass = async (send: SendReminder) => {
      const options = { relay, notifications, send, logger: logger() };
      await drainOutbox(options);
      await drainOutbox(options);
    };
    const emails = async () =>
      rows(
        "select membership_id from notification_deliveries where channel = 'email'",
      );

    beforeEach(async () => {
      await rows(
        `insert into notification_preferences (organization_id, membership_id, email)
         values ($1, $2, true)`,
        [organizationId, membershipIds.dee],
      );
    });

    afterEach(async () => {
      await rows('delete from notification_preferences');
    });

    it('goes once, to those who turned it on only', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const id = await checkpoint('ada', ['cal', 'dee']);

      await pass(send);
      // Nothing is even queued for cal, who has not turned it on.
      const queued = await rows(
        `select 1 from outbox_events o join notification_deliveries d
           on d.id::text = o.payload->>'notificationId'
         where o.type = 'notification.email'`,
      );
      expect(queued).toHaveLength(1);
      // The queued email again, as after a crash before it was marked.
      await rows(
        "update outbox_events set delivered_at = null where type = 'notification.email'",
      );
      await pass(send);
      // The same event again, as after a crash before it was marked.
      await rows(
        "update outbox_events set delivered_at = null where payload->>'checkpointId' = $1",
        [id],
      );
      await pass(send);

      expect(send.mock.calls).toEqual([
        [
          {
            to: 'dee@example.com',
            reason: 'assigned',
            title: 'Step',
            organizationSlug: 'acme',
          },
        ],
      ]);
    });

    it('is retried after a failure, without holding up the inbox', async () => {
      const send = vi.fn().mockRejectedValue(new Error('down'));
      const options = () => ({
        relay,
        notifications,
        send,
        logger: logger(),
      });
      await checkpoint('ada', ['dee']);
      await checkpoint('ada', ['dee']);
      await drainOutbox(options());

      await drainOutbox(options());

      // Only tried once in the pass; both are in the inbox all the same.
      expect(send).toHaveBeenCalledOnce();
      expect(await rows('select 1 from notification_deliveries')).toHaveLength(
        2,
      );
      expect(await emails()).toEqual([]);

      send.mockResolvedValue(undefined);
      await drainOutbox(options());

      expect(send).toHaveBeenCalledTimes(3);
      expect(await emails()).toHaveLength(2);
    });

    it('does not let one refused address stop the others', async () => {
      await rows(
        `insert into notification_preferences (organization_id, membership_id, email)
         values ($1, $2, true)`,
        [organizationId, membershipIds.cal],
      );
      const send = vi.fn(async ({ to }: { to: string }) => {
        if (to.startsWith('cal')) {
          throw Object.assign(new Error('no such box'), { oneMessage: true });
        }
      });
      await checkpoint('ada', ['cal']);
      await checkpoint('ada', ['dee']);

      await pass(send);

      expect(await emails()).toEqual([{ membership_id: membershipIds.dee }]);
      await rows(
        'update outbox_events set delivered_at = now() where delivered_at is null',
      );
    });

    it('is settled when the change is noticed, not when it is sent', async () => {
      const down = vi.fn().mockRejectedValue(new Error('down'));
      const id = await checkpoint('ada', ['dee']);
      await pass(down);
      await rows(
        `insert into notification_preferences (organization_id, membership_id, email)
         values ($1, $2, true)`,
        [organizationId, membershipIds.cal],
      );
      await rows(
        `insert into checkpoint_assignees (organization_id, checkpoint_id, membership_id)
         values ($1, $2, $3)`,
        [organizationId, id, membershipIds.cal],
      );
      const send = vi.fn().mockResolvedValue(undefined);

      await pass(send);

      expect(send.mock.calls.map(([one]) => one.to)).toEqual([
        'dee@example.com',
      ]);
    });

    it('is not sent to someone who has since turned it off, or a day late', async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const down = vi.fn().mockRejectedValue(new Error('down'));
      await checkpoint('ada', ['dee']);
      await pass(down);
      await rows('update notification_preferences set email = false');

      await pass(send);
      await rows('update notification_preferences set email = true');
      await checkpoint('ada', ['dee']);
      await pass(down);
      await rows(
        "update notification_deliveries set delivered_at = now() - interval '25 hours'",
      );
      await pass(send);

      expect(send).not.toHaveBeenCalled();
      expect(
        await rows('select 1 from outbox_events where delivered_at is null'),
      ).toEqual([]);
    });
  });
});
