import {
  createCheckpointRepository,
  createDecisionRepository,
  createDependencyRepository,
  createInitiativeRepository,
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
} from '@relaygrid/db';
import { createTestDatabase, type TestDatabase } from '@relaygrid/db/testing';
import {
  afterAll,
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
    const logger = { error: vi.fn(), info: vi.fn() };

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
});
