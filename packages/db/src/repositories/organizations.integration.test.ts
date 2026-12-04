import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DatabaseConnection } from '../client.js';
import { withContext } from '../context.js';
import {
  memberships,
  outboxEvents,
  users,
  type MembershipRole,
} from '../schema.js';
import { createTestDatabase, type TestDatabase } from '../testing.js';

import {
  createOrganizationRepository,
  type OrganizationRepository,
} from './organizations.js';

describe('organization repository (as the runtime role)', () => {
  let database: TestDatabase;
  let owner: DatabaseConnection;
  let runtime: DatabaseConnection;
  let repository: OrganizationRepository;

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'relaygrid_org_it' });
    ({ owner, runtime } = database);
    repository = createOrganizationRepository(runtime.db);
  });

  afterAll(async () => {
    await database?.drop();
  });

  async function createUser(email: string): Promise<string> {
    const [user] = await runtime.db
      .insert(users)
      .values({ email, name: email })
      .returning();

    return user!.id;
  }

  it('creates an organization and makes the creator its owner', async () => {
    const userId = await createUser('creator@example.com');

    const result = await repository.create(userId, {
      name: 'Acme Logistics',
      slug: 'acme-logistics',
    });

    expect(result).toMatchObject({
      ok: true,
      organization: {
        name: 'Acme Logistics',
        slug: 'acme-logistics',
        role: 'owner',
      },
    });

    const stored = await withContext(runtime.db, { userId }, (tx) =>
      tx.select().from(memberships).where(eq(memberships.userId, userId)),
    );

    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ role: 'owner', removedAt: null });

    // The event was written in the same transaction as the organization.
    const organizationId = result.ok ? result.organization.id : '';
    const events = await withContext(runtime.db, { organizationId }, (tx) =>
      tx.select().from(outboxEvents),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      organizationId,
      actorUserId: userId,
      type: 'organization.created',
      payload: { name: 'Acme Logistics', slug: 'acme-logistics' },
      deliveredAt: null,
    });
  });

  it('reports a taken slug and leaves nothing behind', async () => {
    const first = await createUser('first@example.com');
    const second = await createUser('second@example.com');

    await repository.create(first, { name: 'First', slug: 'contested' });
    const result = await repository.create(second, {
      name: 'Second',
      slug: 'contested',
    });

    expect(result).toEqual({ ok: false, reason: 'slug_taken' });
    // The failed attempt rolled back: no organization or membership remains.
    expect(await repository.listForUser(second)).toEqual([]);

    const leftovers = await owner.pool.query(
      'select count(*)::int as count from memberships where user_id = $1',
      [second],
    );

    expect(leftovers.rows[0].count).toBe(0);

    // Nor does the event of a failed creation.
    const events = await owner.pool.query(
      'select count(*)::int as count from outbox_events where actor_user_id = $1',
      [second],
    );

    expect(events.rows[0].count).toBe(0);
  });

  it('lists only my active organizations, by name', async () => {
    const me = await createUser('lister@example.com');
    const other = await createUser('other@example.com');

    await repository.create(me, { name: 'Zeta', slug: 'list-zeta' });
    await repository.create(me, { name: 'Alpha', slug: 'list-alpha' });
    await repository.create(other, { name: 'Not Mine', slug: 'list-other' });

    const listed = await repository.listForUser(me);

    expect(listed.map((organization) => organization.name)).toEqual([
      'Alpha',
      'Zeta',
    ]);
    expect(listed.every((organization) => organization.role === 'owner')).toBe(
      true,
    );
  });

  it('omits organizations I was removed from', async () => {
    const me = await createUser('removed@example.com');
    const created = await repository.create(me, {
      name: 'Gone',
      slug: 'removed-org',
    });
    const organizationId = created.ok ? created.organization.id : '';

    await withContext(runtime.db, { organizationId }, (tx) =>
      tx
        .update(memberships)
        .set({ removedAt: new Date() })
        .where(eq(memberships.userId, me)),
    );

    expect(await repository.listForUser(me)).toEqual([]);

    // The organization row itself is untouched.
    const stillThere = await owner.pool.query(
      'select count(*)::int as count from organizations where id = $1',
      [organizationId],
    );

    expect(stillThere.rows[0].count).toBe(1);
  });

  async function addMember(
    organizationId: string,
    userId: string,
    role: MembershipRole,
  ): Promise<void> {
    await withContext(runtime.db, { organizationId }, (tx) =>
      tx.insert(memberships).values({ organizationId, userId, role }),
    );
  }

  async function removeMember(
    organizationId: string,
    userId: string,
  ): Promise<void> {
    await withContext(runtime.db, { organizationId }, (tx) =>
      tx
        .update(memberships)
        .set({ removedAt: new Date() })
        .where(eq(memberships.userId, userId)),
    );
  }

  describe('findForMember', () => {
    it('resolves a slug to the organization and my role', async () => {
      const owner = await createUser('find-owner@example.com');
      const viewer = await createUser('find-viewer@example.com');
      const created = await repository.create(owner, {
        name: 'Findable',
        slug: 'findable',
      });
      const organizationId = created.ok ? created.organization.id : '';
      await addMember(organizationId, viewer, 'viewer');

      expect(await repository.findForMember(owner, 'findable')).toEqual({
        id: organizationId,
        name: 'Findable',
        slug: 'findable',
        role: 'owner',
      });
      expect(await repository.findForMember(viewer, 'findable')).toMatchObject({
        role: 'viewer',
      });
    });

    it('gives null for a slug that exists but is not mine, or does not exist', async () => {
      const mine = await createUser('find-mine@example.com');
      const theirs = await createUser('find-theirs@example.com');
      await repository.create(theirs, { name: 'Theirs', slug: 'find-theirs' });

      expect(await repository.findForMember(mine, 'find-theirs')).toBeNull();
      expect(await repository.findForMember(mine, 'no-such-slug')).toBeNull();
    });

    it('gives null once I was removed', async () => {
      const ownerId = await createUser('find-removed-owner@example.com');
      const leaver = await createUser('find-leaver@example.com');
      const created = await repository.create(ownerId, {
        name: 'Leaving',
        slug: 'find-leaving',
      });
      const organizationId = created.ok ? created.organization.id : '';
      await addMember(organizationId, leaver, 'operator');
      await removeMember(organizationId, leaver);

      expect(await repository.findForMember(leaver, 'find-leaving')).toBeNull();
      expect(await repository.findForMember(ownerId, 'find-leaving')).not.toBe(
        null,
      );
    });
  });

  describe('listMembers', () => {
    it('lists the active members of one organization by name', async () => {
      const ada = await createUser('members-ada@example.com');
      const bea = await createUser('members-bea@example.com');
      const gone = await createUser('members-gone@example.com');
      const stranger = await createUser('members-stranger@example.com');
      const first = await repository.create(ada, {
        name: 'Members One',
        slug: 'members-one',
      });
      const second = await repository.create(stranger, {
        name: 'Members Two',
        slug: 'members-two',
      });
      const organizationId = first.ok ? first.organization.id : '';
      void second;
      await addMember(organizationId, bea, 'contributor');
      await addMember(organizationId, gone, 'viewer');
      await removeMember(organizationId, gone);

      const listed = await repository.listMembers(ada, organizationId, {
        limit: 10,
      });

      expect(listed.map((member) => [member.email, member.role])).toEqual([
        ['members-ada@example.com', 'owner'],
        ['members-bea@example.com', 'contributor'],
      ]);
    });

    it('reads a page at a time in name, email order, starting after a key', async () => {
      const ada = await createUser('page-a@example.com');
      const bea = await createUser('page-b@example.com');
      const cat = await createUser('page-c@example.com');
      const created = await repository.create(ada, {
        name: 'Paged',
        slug: 'paged-members',
      });
      const organizationId = created.ok ? created.organization.id : '';
      await addMember(organizationId, cat, 'viewer');
      await addMember(organizationId, bea, 'operator');

      const emails = (rows: readonly { email: string }[]) =>
        rows.map((row) => row.email);

      const first = await repository.listMembers(ada, organizationId, {
        limit: 2,
      });
      const second = await repository.listMembers(ada, organizationId, {
        limit: 2,
        after: [first[1]!.name, first[1]!.email],
      });

      expect(emails(first)).toEqual([
        'page-a@example.com',
        'page-b@example.com',
      ]);
      expect(emails(second)).toEqual(['page-c@example.com']);
    });

    it('pages across ties in the name without skipping or repeating anyone', async () => {
      // Names tie ("Sam" twice) and the email order contradicts the name
      // order ("a-tom" sorts before "sam-1"), so only the full key works.
      async function named(email: string, name: string): Promise<string> {
        const [user] = await runtime.db
          .insert(users)
          .values({ email, name })
          .returning();

        return user!.id;
      }

      const ownerId = await named('tie-owner@example.com', 'Aaron');
      const created = await repository.create(ownerId, {
        name: 'Ties',
        slug: 'tie-members',
      });
      const organizationId = created.ok ? created.organization.id : '';
      await addMember(
        organizationId,
        await named('sam-2@example.com', 'Sam'),
        'viewer',
      );
      await addMember(
        organizationId,
        await named('sam-1@example.com', 'Sam'),
        'viewer',
      );
      await addMember(
        organizationId,
        await named('a-tom@example.com', 'Tom'),
        'viewer',
      );

      const walked: string[] = [];
      let after: [string, string] | null = null;

      for (let guard = 0; guard < 10; guard += 1) {
        const rows = await repository.listMembers(ownerId, organizationId, {
          limit: 1,
          after,
        });

        if (rows.length === 0) {
          break;
        }

        walked.push(rows[0]!.email);
        after = [rows[0]!.name, rows[0]!.email];
      }

      expect(walked).toEqual([
        'tie-owner@example.com',
        'sam-1@example.com',
        'sam-2@example.com',
        'a-tom@example.com',
      ]);
    });
  });
});
