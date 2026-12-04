import { randomBytes } from 'node:crypto';

import {
  createDatabase,
  createOrganizationRepository,
  memberships,
  runMigrations,
  runtimeRoleName,
  setRuntimeRolePassword,
  users,
  withContext,
  type DatabaseConnection,
  type MembershipRole,
} from '@relaygrid/db';
import { createLogger } from '@relaygrid/observability';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AuthenticatedSession, AuthPort } from '../auth/port.js';
import { createApiServer } from '../server.js';

const baseUrl =
  process.env['DATABASE_URL'] ??
  'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid';
const testDatabaseName = `relaygrid_tenant_it_${randomBytes(6).toString('hex')}`;
// The runtime role is cluster-wide, so tests must set the password the stack
// is configured with. Any other value locks out an API started afterwards.
const runtimeRolePassword =
  process.env['RUNTIME_ROLE_PASSWORD'] ?? 'relaygrid_app';

function urlForDatabase(name: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;

  return url.toString();
}

/**
 * Real database, real repository, real routes and row-level security. Only
 * sign-in is faked: the `x-test-user` header names who is signed in.
 */
describe('organization-scoped routes against PostgreSQL', () => {
  const admin = createDatabase(baseUrl);
  const sessions = new Map<string, AuthenticatedSession>();
  let owner: DatabaseConnection;
  let connection: DatabaseConnection;
  let server: ReturnType<typeof createApiServer>;
  let acmeId = '';
  let boltId = '';

  const auth: AuthPort = {
    handle: () => Promise.resolve(new Response('unused')),
    getSession: (headers) =>
      Promise.resolve(sessions.get(headers.get('x-test-user') ?? '') ?? null),
  };

  async function signUp(name: string): Promise<string> {
    const [user] = await connection.db
      .insert(users)
      .values({ email: `${name}@example.com`, name })
      .returning();
    const id = user!.id;

    sessions.set(name, {
      user: { id, email: `${name}@example.com`, name },
      session: { id: `session-${name}`, expiresAt: new Date('2030-01-01') },
    });

    return id;
  }

  async function addMember(
    organizationId: string,
    userId: string,
    role: MembershipRole,
  ): Promise<void> {
    await withContext(connection.db, { organizationId }, (tx) =>
      tx.insert(memberships).values({ organizationId, userId, role }),
    );
  }

  function get(as: string | null, url: string) {
    return server.inject({
      method: 'GET',
      url,
      headers: as ? { 'x-test-user': as } : {},
    });
  }

  beforeAll(async () => {
    await admin.pool.query(`create database ${testDatabaseName}`);
    owner = createDatabase(urlForDatabase(testDatabaseName));
    await runMigrations(owner.db);
    await setRuntimeRolePassword(owner.pool, runtimeRolePassword);

    const runtimeUrl = new URL(urlForDatabase(testDatabaseName));
    runtimeUrl.username = runtimeRoleName;
    runtimeUrl.password = runtimeRolePassword;
    connection = createDatabase(runtimeUrl.toString());

    const organizations = createOrganizationRepository(connection.db);

    server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      auth,
      organizations,
    });

    const ada = await signUp('ada');
    const bob = await signUp('bob');
    const cy = await signUp('cy');
    const di = await signUp('di');
    const eve = await signUp('eve');

    const acme = await organizations.create(ada, {
      name: 'Acme',
      slug: 'acme',
    });
    const bolt = await organizations.create(bob, {
      name: 'Bolt',
      slug: 'bolt',
    });

    acmeId = acme.ok ? acme.organization.id : '';
    boltId = bolt.ok ? bolt.organization.id : '';
    await addMember(acmeId, cy, 'viewer');
    await addMember(acmeId, di, 'operator');
    void eve;
  });

  afterAll(async () => {
    await server?.close();
    await connection?.close();
    await owner?.close();
    await admin.pool.query(
      `drop database if exists ${testDatabaseName} with (force)`,
    );
    await admin.close();
  });

  it('answers 401 without a session', async () => {
    expect((await get(null, '/v1/orgs/acme')).statusCode).toBe(401);
    expect((await get(null, '/v1/orgs/acme/members')).statusCode).toBe(401);
  });

  it('shows a member their organization and role', async () => {
    const response = await get('cy', '/v1/orgs/acme');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      organization: { id: acmeId, name: 'Acme', slug: 'acme', role: 'viewer' },
    });
  });

  it("answers 404 for another organization's slug, the same as for a missing one", async () => {
    const other = await get('bob', '/v1/orgs/acme');
    const missing = await get('bob', '/v1/orgs/no-such-org');

    expect(other.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect(other.body).toBe(missing.body);
    expect((await get('bob', '/v1/orgs/acme/members')).statusCode).toBe(404);
    expect((await get('ada', '/v1/orgs/bolt')).statusCode).toBe(404);
  });

  it('answers 404 to a user with no organization at all', async () => {
    expect((await get('eve', '/v1/orgs/acme')).statusCode).toBe(404);
  });

  it("does not let another organization's id in the query change the organization", async () => {
    // Bob owns Bolt. Naming Bolt's id while using Acme's slug must not
    // reach Bolt, and a member of Acme gets a validation error, not Bolt.
    const asNonMember = await get(
      'bob',
      `/v1/orgs/acme?organization_id=${boltId}`,
    );
    const asMember = await get(
      'ada',
      `/v1/orgs/acme?organization_id=${boltId}`,
    );

    expect(asNonMember.statusCode).toBe(404);
    expect(asMember.statusCode).toBe(400);
    expect(asMember.json()).toMatchObject({
      error: { code: 'validation_failed', fields: ['organization_id'] },
    });
  });

  it('lets owners and operators list members, and only this organization', async () => {
    const asOwner = await get('ada', '/v1/orgs/acme/members');
    const asOperator = await get('di', '/v1/orgs/acme/members');

    expect(asOwner.statusCode).toBe(200);
    expect(asOperator.statusCode).toBe(200);

    const emails = (
      asOwner.json() as { members: { email: string; role: string }[] }
    ).members.map((member) => [member.email, member.role]);

    expect(emails).toEqual([
      ['ada@example.com', 'owner'],
      ['cy@example.com', 'viewer'],
      ['di@example.com', 'operator'],
    ]);
  });

  it('refuses a viewer the member list', async () => {
    const response = await get('cy', '/v1/orgs/acme/members');

    expect(response.statusCode).toBe(403);
    expect(response.body).not.toContain('ada@example.com');
  });

  it('stops serving a member who was removed', async () => {
    const frank = await signUp('frank');
    await addMember(acmeId, frank, 'operator');

    expect((await get('frank', '/v1/orgs/acme')).statusCode).toBe(200);

    await owner.pool.query(
      'update memberships set removed_at = now() where user_id = $1',
      [frank],
    );

    expect((await get('frank', '/v1/orgs/acme')).statusCode).toBe(404);
    expect((await get('frank', '/v1/orgs/acme/members')).statusCode).toBe(404);
  });
});
