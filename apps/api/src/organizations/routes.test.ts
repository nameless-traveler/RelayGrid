import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedSession, AuthPort } from '../auth/port.js';
import { createApiServer } from '../server.js';

import type { OrganizationService, OrganizationSummary } from './port.js';

const session: AuthenticatedSession = {
  user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
  session: { id: 'session-1', expiresAt: new Date('2030-01-01T00:00:00Z') },
};

const acme: OrganizationSummary = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Acme Logistics',
  slug: 'acme-logistics',
  role: 'owner',
};

function createFakeOrganizations(overrides: Partial<OrganizationService> = {}) {
  return {
    create: vi.fn<OrganizationService['create']>(() =>
      Promise.resolve({ ok: true, organization: acme }),
    ),
    listForUser: vi.fn<OrganizationService['listForUser']>(() =>
      Promise.resolve([acme]),
    ),
    findForMember: vi.fn<OrganizationService['findForMember']>(() =>
      Promise.resolve(acme),
    ),
    listMembers: vi.fn<OrganizationService['listMembers']>(() =>
      Promise.resolve([]),
    ),
    ...overrides,
  } satisfies OrganizationService;
}

describe('organization routes', () => {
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

  it('has no organization routes when the service is not provided', async () => {
    const server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      auth: {
        handle: () => Promise.resolve(new Response('ok')),
        getSession: () => Promise.resolve(session),
      },
    });
    servers.add(server);

    const response = await server.inject({ method: 'GET', url: '/v1/orgs' });

    expect(response.statusCode).toBe(404);
  });

  it('answers 404, without asking the service, for a slug that cannot exist', async () => {
    const organizations = createFakeOrganizations();
    const server = createServer(organizations);

    for (const slug of ['%00abc', 'a%00b', 'Acme', 'a_b', 'x'.repeat(64)]) {
      const response = await server.inject({
        method: 'GET',
        url: `/v1/orgs/${slug}/members`,
      });

      expect(response.statusCode, slug).toBe(404);
    }

    expect(organizations.findForMember).not.toHaveBeenCalled();
  });

  it('sends X-Content-Type-Options: nosniff on every kind of answer', async () => {
    const server = createServer(createFakeOrganizations());

    for (const url of [
      '/health/live',
      '/v1/orgs',
      '/v1/orgs/nope/members',
      '/nowhere',
    ]) {
      const response = await server.inject({ method: 'GET', url });

      expect(response.headers['x-content-type-options'], url).toBe('nosniff');
    }
  });

  describe('GET /v1/orgs', () => {
    it('requires a session and does not touch the service without one', async () => {
      const organizations = createFakeOrganizations();
      const server = createServer(organizations, false);

      const response = await server.inject({ method: 'GET', url: '/v1/orgs' });

      expect(response.statusCode).toBe(401);
      expect(organizations.listForUser).not.toHaveBeenCalled();
    });

    it("lists the signed-in user's organizations", async () => {
      const organizations = createFakeOrganizations();
      const server = createServer(organizations);

      const response = await server.inject({ method: 'GET', url: '/v1/orgs' });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ organizations: [acme] });
      expect(organizations.listForUser).toHaveBeenCalledWith('user-1');
    });
  });

  describe('POST /v1/orgs', () => {
    function post(
      server: ReturnType<typeof createServer>,
      payload: Record<string, unknown>,
    ) {
      return server.inject({ method: 'POST', url: '/v1/orgs', payload });
    }

    it('requires a session', async () => {
      const organizations = createFakeOrganizations();
      const server = createServer(organizations, false);

      const response = await post(server, { name: 'Acme', slug: 'acme' });

      expect(response.statusCode).toBe(401);
      expect(organizations.create).not.toHaveBeenCalled();
    });

    it('creates an organization for the signed-in user with a trimmed name', async () => {
      const organizations = createFakeOrganizations();
      const server = createServer(organizations);

      const response = await post(server, {
        name: '  Acme Logistics  ',
        slug: 'acme-logistics',
      });

      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({ organization: acme });
      expect(organizations.create).toHaveBeenCalledWith('user-1', {
        name: 'Acme Logistics',
        slug: 'acme-logistics',
      });
    });

    it('ignores an organization id or role sent by the client', async () => {
      const organizations = createFakeOrganizations();
      const server = createServer(organizations);

      await post(server, {
        name: 'Acme',
        slug: 'acme',
        id: '22222222-2222-4222-8222-222222222222',
        organization_id: '22222222-2222-4222-8222-222222222222',
        role: 'viewer',
      });

      expect(organizations.create).toHaveBeenCalledWith('user-1', {
        name: 'Acme',
        slug: 'acme',
      });
    });

    it.each([
      [
        'an uppercase slug',
        { name: 'Acme', slug: 'Acme' },
        [{ path: 'slug', code: 'invalid_format' }],
      ],
      [
        'a slug with spaces',
        { name: 'Acme', slug: 'a b' },
        [{ path: 'slug', code: 'invalid_format' }],
      ],
      [
        'a leading hyphen',
        { name: 'Acme', slug: '-acme' },
        [{ path: 'slug', code: 'invalid_format' }],
      ],
      [
        'a double hyphen',
        { name: 'Acme', slug: 'a--b' },
        [{ path: 'slug', code: 'invalid_format' }],
      ],
      [
        'a 64-character slug',
        { name: 'Acme', slug: 'a'.repeat(64) },
        [{ path: 'slug', code: 'too_big' }],
      ],
      [
        'a reserved slug',
        { name: 'Acme', slug: 'new' },
        [{ path: 'slug', code: 'invalid' }],
      ],
      [
        'a blank name',
        { name: '   ', slug: 'acme' },
        [{ path: 'name', code: 'too_small' }],
      ],
      [
        'a missing name',
        { slug: 'acme' },
        [{ path: 'name', code: 'invalid_type' }],
      ],
      [
        'a 101-character name',
        { name: 'a'.repeat(101), slug: 'acme' },
        [{ path: 'name', code: 'too_big' }],
      ],
      [
        'a wrong type',
        { name: 42, slug: 'acme' },
        [{ path: 'name', code: 'invalid_type' }],
      ],
    ])(
      'rejects %s without calling the service',
      async (_label, body, fields) => {
        const organizations = createFakeOrganizations();
        const server = createServer(organizations);

        const response = await post(server, body);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
          error: {
            code: 'validation_failed',
            message: 'The request is not valid.',
            correlationId: expect.any(String),
            fields,
          },
        });
        expect(organizations.create).not.toHaveBeenCalled();
      },
    );

    it('reports a taken slug as a conflict', async () => {
      const organizations = createFakeOrganizations({
        create: vi.fn(() =>
          Promise.resolve({ ok: false, reason: 'slug_taken' } as const),
        ),
      });
      const server = createServer(organizations);

      const response = await post(server, { name: 'Acme', slug: 'acme' });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({
        error: {
          code: 'slug_taken',
          message: 'That slug is already in use.',
          correlationId: expect.any(String),
        },
      });
    });
  });
});
