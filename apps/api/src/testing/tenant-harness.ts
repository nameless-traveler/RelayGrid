import {
  createActivityRepository,
  createAttachmentRepository,
  createInboxRepository,
  createInvitationRepository,
  createMemberRepository,
  createCheckpointRepository,
  createDecisionRepository,
  createDependencyRepository,
  createReadinessCheckRepository,
  createReadinessFactsRepository,
  createInitiativeRepository,
  createWorkstreamRepository,
  createOrganizationRepository,
  memberships,
  users,
  withContext,
  type MembershipRole,
} from '@relaygrid/db';
import { createTestDatabase, type TestDatabase } from '@relaygrid/db/testing';
import { createLogger } from '@relaygrid/observability';

import type { AuthenticatedSession, AuthPort } from '../auth/port.js';
import type { InvitationMessage } from '../invitations/port.js';
import type { ChangeStreamTiming } from '../notifications/stream.js';
import { createApiServer } from '../server.js';
import { pathsInRouteTable } from './route-table.js';

/**
 * A small multi-tenant world on a real database, for tests that must prove
 * one organization cannot reach another's data.
 *
 * Real: PostgreSQL, the runtime role with row-level security, the repository,
 * and every route. Faked: sign-in only. A request names who is signed in with
 * the `x-test-user` header; sign-in itself is covered by the auth tests.
 *
 *   acme   ada (owner), oli (operator), con (contributor), vic (viewer),
 *          dual (owner), gone (operator, removed)
 *   bolt   bob (owner), dual (viewer)
 *   loner  belongs to no organization
 *
 * Import it only from tests.
 */

export { pathsInRouteTable };

export type ApiServer = ReturnType<typeof createApiServer>;
export type TestResponse = Awaited<ReturnType<ApiServer['inject']>>;
import type { ObjectStorage } from '../attachments/storage.js';
import { createFakeStorage } from './fake-storage.js';

export interface TenantRoute {
  readonly method: string;
  readonly url: string;
}

export interface TenantRequest {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly url: string;
  readonly payload?: Record<string, unknown>;
}

export interface WorldOrganization {
  readonly id: string;
  readonly slug: string;
}

export interface TenantWorld {
  readonly database: TestDatabase;
  readonly server: ApiServer;
  readonly acme: WorldOrganization;
  readonly bolt: WorldOrganization;
  /** One Acme member for each role, by user name. */
  readonly roleUsers: Readonly<Record<MembershipRole, string>>;
  /** Every route whose path contains `:orgSlug`, found as it was registered. */
  readonly tenantRoutes: readonly TenantRoute[];
  /** Every `:orgSlug` path in the server's route table, as a cross-check. */
  readonly tenantPathsInRouteTable: readonly string[];
  /** The invitation emails sent, newest last. */
  readonly invitationEmails: readonly InvitationMessage[];
  /** The id and email of a user, by name. */
  user(name: string): { readonly id: string; readonly email: string };
  /** Sends a request as the named user, or signed out when `as` is null. */
  request(as: string | null, request: TenantRequest): Promise<TestResponse>;
  addMember(
    organizationId: string,
    userName: string,
    role: MembershipRole,
  ): Promise<void>;
  removeMember(organizationId: string, userName: string): Promise<void>;
  close(): Promise<void>;
}

export async function createTenantWorld({
  // The stream says where things stand and ends, so a request completes.
  changeStream = { lifetimeMs: 0 },
  storage = createFakeStorage(),
  virusScanning = false,
}: {
  changeStream?: ChangeStreamTiming;
  storage?: ObjectStorage;
  virusScanning?: boolean;
} = {}): Promise<TenantWorld> {
  const database = await createTestDatabase({ prefix: 'relaygrid_tenant_it' });
  const sessions = new Map<string, AuthenticatedSession>();
  const accounts = new Map<string, { id: string; email: string }>();
  const { db } = database.runtime;
  const organizations = createOrganizationRepository(db);
  const invitationEmails: InvitationMessage[] = [];

  const auth: AuthPort = {
    handle: () => Promise.resolve(new Response('unused')),
    getSession: (headers) =>
      Promise.resolve(sessions.get(headers.get('x-test-user') ?? '') ?? null),
  };
  const server = createApiServer({
    logger: createLogger({ level: 'silent', service: 'api' }),
    activity: createActivityRepository(db),
    inbox: createInboxRepository(db),
    members: createMemberRepository(db),
    invitations: {
      invitations: createInvitationRepository(db),
      send: (message) => {
        invitationEmails.push(message);

        return Promise.resolve();
      },
    },
    changeStream,
    auth,
    checkpoints: createCheckpointRepository(db),
    files: {
      attachments: createAttachmentRepository(db),
      storage,
      virusScanning,
    },
    dependencies: createDependencyRepository(db),
    checks: createReadinessCheckRepository(db),
    decisions: createDecisionRepository(db),
    summaries: createReadinessFactsRepository(db),
    initiatives: createInitiativeRepository(db),
    organizations,
    workstreams: createWorkstreamRepository(db),
  });

  try {
    // Added before the server starts, so it sees the routes of every plugin.
    const tenantRoutes: TenantRoute[] = [];

    server.addHook('onRoute', (route) => {
      if (route.url.includes(':orgSlug')) {
        for (const method of [route.method].flat()) {
          tenantRoutes.push({ method, url: route.url });
        }
      }
    });
    await server.ready();

    const tenantPathsInRouteTable = [
      ...new Set(
        pathsInRouteTable(server.printRoutes({ commonPrefix: false })).filter(
          (path) => path.includes(':orgSlug'),
        ),
      ),
    ];

    function user(name: string) {
      const account = accounts.get(name);

      if (!account) {
        throw new Error(`The test world has no user named ${name}.`);
      }

      return account;
    }

    async function signUp(name: string): Promise<void> {
      const email = `${name}@example.com`;
      const [created] = await db
        .insert(users)
        .values({ email, name })
        .returning();

      accounts.set(name, { id: created!.id, email });
      sessions.set(name, {
        user: { id: created!.id, email, name },
        session: { id: `session-${name}`, expiresAt: new Date('2030-01-01') },
      });
    }

    async function addMember(
      organizationId: string,
      userName: string,
      role: MembershipRole,
    ): Promise<void> {
      const userId = user(userName).id;

      await withContext(db, { organizationId }, (tx) =>
        tx.insert(memberships).values({ organizationId, userId, role }),
      );
    }

    async function removeMember(
      organizationId: string,
      userName: string,
    ): Promise<void> {
      // Directly, so that a test can set one up without the route's rules.
      await database.owner.pool.query(
        'update memberships set removed_at = now() where organization_id = $1 and user_id = $2',
        [organizationId, user(userName).id],
      );
    }

    for (const name of [
      'ada',
      'oli',
      'con',
      'vic',
      'dual',
      'gone',
      'bob',
      'loner',
    ]) {
      await signUp(name);
    }

    const created = await Promise.all([
      organizations.create(user('ada').id, { name: 'Acme', slug: 'acme' }),
      organizations.create(user('bob').id, { name: 'Bolt', slug: 'bolt' }),
    ]);
    const [acme, bolt] = created.map((result) => {
      if (!result.ok) {
        throw new Error('The test world could not create its organizations.');
      }

      return { id: result.organization.id, slug: result.organization.slug };
    }) as [WorldOrganization, WorldOrganization];

    await addMember(acme.id, 'oli', 'operator');
    await addMember(acme.id, 'con', 'contributor');
    await addMember(acme.id, 'vic', 'viewer');
    await addMember(acme.id, 'dual', 'owner');
    await addMember(acme.id, 'gone', 'operator');
    await addMember(bolt.id, 'dual', 'viewer');
    await removeMember(acme.id, 'gone');

    return {
      database,
      server,
      invitationEmails,
      acme,
      bolt,
      roleUsers: {
        owner: 'ada',
        operator: 'oli',
        contributor: 'con',
        viewer: 'vic',
      } satisfies Record<MembershipRole, string>,
      tenantRoutes,
      tenantPathsInRouteTable,
      user,
      request: (as, { method = 'GET', url, payload }) =>
        server.inject({
          method,
          url,
          headers: as ? { 'x-test-user': as } : {},
          ...(payload ? { payload } : {}),
        }),
      addMember,
      removeMember,
      close: async () => {
        await server.close();
        await database.drop();
      },
    };
  } catch (error) {
    await server.close().catch(() => undefined);
    await database.drop().catch(() => undefined);
    throw error;
  }
}
