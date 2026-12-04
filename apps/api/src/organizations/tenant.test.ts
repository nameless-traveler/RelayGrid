import { createLogger } from '@relaygrid/observability';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedSession, AuthPort } from '../auth/port.js';
import { registerErrorHandling } from '../http/error-handler.js';
import { createApiServer } from '../server.js';

import {
  createMemberGuard,
  getTenant,
  rejectClientOrganizationId,
  requireRole,
  type TenantContext,
} from './context.js';
import type {
  MembershipRole,
  OrganizationMember,
  OrganizationService,
  OrganizationSummary,
} from './port.js';

const session: AuthenticatedSession = {
  user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
  session: { id: 'session-1', expiresAt: new Date('2030-01-01T00:00:00Z') },
};

function summaryWithRole(role: MembershipRole): OrganizationSummary {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Acme Logistics',
    slug: 'acme-logistics',
    role,
  };
}

const members: OrganizationMember[] = [
  { userId: 'user-1', name: 'Ada', email: 'ada@example.com', role: 'owner' },
];

function createFakeOrganizations(found: OrganizationSummary | null) {
  return {
    create: vi.fn<OrganizationService['create']>(),
    listForUser: vi.fn<OrganizationService['listForUser']>(),
    findForMember: vi.fn<OrganizationService['findForMember']>(() =>
      Promise.resolve(found),
    ),
    listMembers: vi.fn<OrganizationService['listMembers']>(() =>
      Promise.resolve(members),
    ),
  } satisfies OrganizationService;
}

describe('organization-scoped routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(organizations: OrganizationService, signedIn = true) {
    const auth: AuthPort = {
      handle: () => Promise.resolve(new Response('ok')),
      getSession: () => Promise.resolve(signedIn ? session : null),
    };
    const server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      auth,
      organizations,
    });
    servers.add(server);

    return server;
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  it.each(['/v1/orgs/acme-logistics', '/v1/orgs/acme-logistics/members'])(
    'requires a session for %s before looking anything up',
    async (url) => {
      const organizations = createFakeOrganizations(summaryWithRole('owner'));
      const server = createServer(organizations, false);

      const response = await server.inject({ method: 'GET', url });

      expect(response.statusCode).toBe(401);
      expect(organizations.findForMember).not.toHaveBeenCalled();
    },
  );

  it.each(['/v1/orgs/not-mine', '/v1/orgs/not-mine/members'])(
    'answers 404 for %s when the caller is not a member',
    async (url) => {
      const organizations = createFakeOrganizations(null);
      const server = createServer(organizations);

      const response = await server.inject({ method: 'GET', url });

      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({
        error: {
          code: 'not_found',
          message: 'Organization not found.',
          correlationId: expect.any(String),
        },
      });
      expect(organizations.findForMember).toHaveBeenCalledWith(
        'user-1',
        'not-mine',
      );
      expect(organizations.listMembers).not.toHaveBeenCalled();
    },
  );

  it('returns the organization and my role for any member', async () => {
    const organizations = createFakeOrganizations(summaryWithRole('viewer'));
    const server = createServer(organizations);

    const response = await server.inject({
      method: 'GET',
      url: '/v1/orgs/acme-logistics',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      organization: summaryWithRole('viewer'),
    });
  });

  it('rejects an organization id in the query string', async () => {
    const organizations = createFakeOrganizations(summaryWithRole('owner'));
    const server = createServer(organizations);

    const response = await server.inject({
      method: 'GET',
      url: '/v1/orgs/acme-logistics?organization_id=22222222-2222-4222-8222-222222222222',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: {
        code: 'validation_failed',
        fields: [{ path: 'organization_id', code: 'not_allowed' }],
      },
    });
  });

  it('does not tell a non-member that an organization id was rejected', async () => {
    // Membership is checked first, so the 404 never depends on the query.
    const server = createServer(createFakeOrganizations(null));

    const response = await server.inject({
      method: 'GET',
      url: '/v1/orgs/not-mine?organizationId=x',
    });

    expect(response.statusCode).toBe(404);
  });

  describe('GET /v1/orgs/:orgSlug/members', () => {
    it.each<MembershipRole>(['owner', 'operator'])(
      'lists members for a %s, scoped to the verified organization',
      async (role) => {
        const organizations = createFakeOrganizations(summaryWithRole(role));
        const server = createServer(organizations);

        const response = await server.inject({
          method: 'GET',
          url: '/v1/orgs/acme-logistics/members',
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ items: members, nextCursor: null });
        expect(organizations.listMembers).toHaveBeenCalledWith(
          'user-1',
          summaryWithRole(role).id,
          // One more than the default page size, to learn if there is a next page.
          { limit: 26, after: null },
        );
      },
    );

    describe('paging', () => {
      const three: OrganizationMember[] = [
        { userId: 'u1', name: 'Ada', email: 'ada@example.com', role: 'owner' },
        { userId: 'u2', name: 'Bea', email: 'bea@example.com', role: 'viewer' },
        { userId: 'u3', name: 'Cy', email: 'cy@example.com', role: 'viewer' },
      ];

      function createPagingServer() {
        const organizations = createFakeOrganizations(summaryWithRole('owner'));
        organizations.listMembers.mockResolvedValue(three);

        return { organizations, server: createServer(organizations) };
      }

      it('returns a page and a cursor that points at its last member', async () => {
        const { organizations, server } = createPagingServer();

        const first = await server.inject({
          method: 'GET',
          url: '/v1/orgs/acme-logistics/members?limit=2',
        });
        const { items, nextCursor } = first.json();

        expect(items).toEqual(three.slice(0, 2));
        expect(nextCursor).toEqual(expect.any(String));

        await server.inject({
          method: 'GET',
          url: `/v1/orgs/acme-logistics/members?limit=2&cursor=${nextCursor}`,
        });

        expect(organizations.listMembers).toHaveBeenLastCalledWith(
          'user-1',
          summaryWithRole('owner').id,
          { limit: 3, after: ['Bea', 'bea@example.com'] },
        );
      });

      it.each([
        ['a limit of zero', '?limit=0', 'limit', 'too_small'],
        ['a limit over the maximum', '?limit=101', 'limit', 'too_big'],
        [
          'a limit that is not a number',
          '?limit=many',
          'limit',
          'invalid_type',
        ],
        [
          'a cursor that is not base64 JSON',
          '?cursor=!!!',
          'cursor',
          'invalid_cursor',
        ],
        [
          'a cursor of the wrong shape',
          `?cursor=${Buffer.from(JSON.stringify([1, 2])).toString('base64url')}`,
          'cursor',
          'invalid_cursor',
        ],
      ])(
        'rejects %s without reading members',
        async (_label, query, path, code) => {
          const { organizations, server } = createPagingServer();

          const response = await server.inject({
            method: 'GET',
            url: `/v1/orgs/acme-logistics/members${query}`,
          });

          expect(response.statusCode).toBe(400);
          expect(response.json().error.fields).toEqual([{ path, code }]);
          expect(organizations.listMembers).not.toHaveBeenCalled();
        },
      );
    });

    it.each<MembershipRole>(['contributor', 'viewer'])(
      'refuses a %s without reading any members',
      async (role) => {
        const organizations = createFakeOrganizations(summaryWithRole(role));
        const server = createServer(organizations);

        const response = await server.inject({
          method: 'GET',
          url: '/v1/orgs/acme-logistics/members',
        });

        expect(response.statusCode).toBe(403);
        expect(response.json()).toEqual({
          error: {
            code: 'forbidden',
            message: 'Your role does not allow this action.',
            correlationId: expect.any(String),
          },
        });
        expect(organizations.listMembers).not.toHaveBeenCalled();
      },
    );
  });
});

describe('tenant guards on their own', () => {
  function createGuardServer(role: MembershipRole) {
    const server = Fastify({
      loggerInstance: createLogger({ level: 'silent', service: 'api' }),
    });
    const tenant: TenantContext = {
      organization: { id: 'org-1', name: 'Acme', slug: 'acme' },
      member: { userId: 'user-1', role },
    };

    registerErrorHandling(server);
    server.decorateRequest('tenant', null);
    server.addHook('onRequest', (request, _reply, done) => {
      request.tenant = tenant;
      done();
    });
    server.get('/operate', { preHandler: requireRole('operator') }, () => ({
      ok: true,
    }));
    server.post('/write', { preHandler: rejectClientOrganizationId }, () => ({
      ok: true,
    }));

    return server;
  }

  it.each<[MembershipRole, number]>([
    ['owner', 403],
    ['operator', 200],
    ['contributor', 403],
    ['viewer', 403],
  ])('requireRole("operator") gives a %s a %i', async (role, status) => {
    const server = createGuardServer(role);

    const response = await server.inject({ method: 'GET', url: '/operate' });

    expect(response.statusCode).toBe(status);
    await server.close();
  });

  it.each([
    ['organization_id', { organization_id: 'x', title: 'T' }],
    ['organizationId', { organizationId: 'x', title: 'T' }],
  ])('rejects %s in a request body', async (field, payload) => {
    const server = createGuardServer('owner');

    const response = await server.inject({
      method: 'POST',
      url: '/write',
      payload,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: {
        code: 'validation_failed',
        fields: [{ path: field, code: 'not_allowed' }],
      },
    });
    await server.close();
  });

  it('lets a body without an organization id through', async () => {
    const server = createGuardServer('owner');

    const response = await server.inject({
      method: 'POST',
      url: '/write',
      payload: { title: 'T' },
    });

    expect(response.statusCode).toBe(200);
    await server.close();
  });

  it('fails closed when mounted on a route without :orgSlug', async () => {
    const organizations = createFakeOrganizations(summaryWithRole('owner'));
    const server = Fastify();

    server.decorateRequest('authSession', null);
    server.decorateRequest('tenant', null);
    server.addHook('onRequest', (request, _reply, done) => {
      request.authSession = session;
      done();
    });
    server.get(
      '/misconfigured',
      {
        preHandler: createMemberGuard(organizations),
      },
      () => ({ ok: true }),
    );

    const response = await server.inject({
      method: 'GET',
      url: '/misconfigured',
    });

    expect(response.statusCode).toBe(404);
    expect(organizations.findForMember).not.toHaveBeenCalled();
    await server.close();
  });

  it('refuses to read a tenant that was never resolved', async () => {
    const server = Fastify();

    server.decorateRequest('tenant', null);
    server.get('/x', (request) => getTenant(request));

    const response = await server.inject({ method: 'GET', url: '/x' });

    expect(response.statusCode).toBe(500);
    await server.close();
  });
});
