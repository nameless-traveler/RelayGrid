import {
  checkpointDependencyPageSchema,
  dependencyResponseSchema,
} from '@relaygrid/contracts';
import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedSession, AuthPort } from '../auth/port.js';
import { encodeCursor } from '../http/pagination.js';
import type {
  MembershipRole,
  OrganizationService,
} from '../organizations/port.js';
import { createApiServer } from '../server.js';

import type { CheckpointDependency, DependencyService } from './port.js';

const session: AuthenticatedSession = {
  user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
  session: { id: 'session-1', expiresAt: new Date('2030-01-01T00:00:00Z') },
};

const organizationId = '11111111-1111-4111-8111-111111111111';
const from = '22222222-2222-4222-8222-222222222222';
const to = '33333333-3333-4333-8333-333333333333';
const edgeId = '44444444-4444-4444-8444-444444444444';
const context = { userId: 'user-1', organizationId };

const edge = {
  id: edgeId,
  fromCheckpointId: from,
  toCheckpointId: to,
  createdAt: new Date('2027-01-01T00:00:00Z'),
};

function listed(id: string, title: string): CheckpointDependency {
  return {
    id,
    direction: 'blocked_by',
    createdAt: edge.createdAt,
    checkpoint: {
      id: from,
      title,
      status: 'completed',
      dueDate: null,
      workstreamId: to,
      workstreamName: 'Yard',
      initiativeId: edgeId,
      initiativeName: 'Launch',
    },
  };
}

function fakeDependencies(overrides: Partial<DependencyService> = {}) {
  return {
    add: vi.fn<DependencyService['add']>(() =>
      Promise.resolve({ ok: true, dependency: edge }),
    ),
    remove: vi.fn<DependencyService['remove']>(() =>
      Promise.resolve({ ok: true }),
    ),
    list: vi.fn<DependencyService['list']>(() => Promise.resolve([])),
    ...overrides,
  } satisfies DependencyService;
}

describe('dependency routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(dependencies: DependencyService, role = 'owner') {
    const organizations = {
      findForMember: vi.fn<OrganizationService['findForMember']>(() =>
        Promise.resolve({
          id: organizationId,
          name: 'Acme',
          slug: 'acme',
          role: role as MembershipRole,
        }),
      ),
    } as unknown as OrganizationService;
    const auth: AuthPort = {
      handle: () => Promise.resolve(new Response('ok')),
      getSession: () => Promise.resolve(session),
    };
    const server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      auth,
      organizations,
      dependencies,
    });

    servers.add(server);

    return server;
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  const listUrl = `/v1/orgs/acme/checkpoints/${to}/dependencies`;
  const addUrl = '/v1/orgs/acme/dependencies';
  const oneUrl = `${addUrl}/${edgeId}`;
  const body = { fromCheckpointId: from, toCheckpointId: to };

  it('adds an edge for the verified tenant and answers 201', async () => {
    const dependencies = fakeDependencies();
    const response = await createServer(dependencies).inject({
      method: 'POST',
      url: addUrl,
      payload: body,
    });

    expect(response.statusCode).toBe(201);
    expect(dependencyResponseSchema.parse(response.json()).dependency.id).toBe(
      edgeId,
    );
    expect(dependencies.add).toHaveBeenCalledExactlyOnceWith(context, body);
  });

  it.each([
    'self_dependency',
    'duplicate_dependency',
    'would_create_cycle',
  ] as const)('answers 400 with %s on toCheckpointId', async (problem) => {
    const response = await createServer(
      fakeDependencies({
        add: () =>
          Promise.resolve({
            ok: false,
            reason: 'invalid',
            problems: [problem],
          }),
      }),
    ).inject({ method: 'POST', url: addUrl, payload: body });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: {
        code: 'validation_failed',
        fields: [{ path: 'toCheckpointId', code: problem }],
      },
    });
  });

  it.each([
    ['not_found', 'Checkpoint not found.'],
    ['not_a_member', 'Organization not found.'],
  ] as const)('answers 404 when adding is %s', async (reason, message) => {
    const response = await createServer(
      fakeDependencies({
        add: () => Promise.resolve({ ok: false, reason }),
      }),
    ).inject({ method: 'POST', url: addUrl, payload: body });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { message } });
  });

  it.each([
    ['an id for the edge', { ...body, id: edgeId }],
    ['a value that is not an id', { ...body, toCheckpointId: 'x' }],
    ['a missing end', { fromCheckpointId: from }],
  ])('refuses %s without calling the repository', async (_, payload) => {
    const dependencies = fakeDependencies();
    const response = await createServer(dependencies).inject({
      method: 'POST',
      url: addUrl,
      payload,
    });

    expect(response.statusCode).toBe(400);
    expect(dependencies.add).not.toHaveBeenCalled();
  });

  it('removes an edge and answers 204 with no body', async () => {
    const dependencies = fakeDependencies();
    const response = await createServer(dependencies).inject({
      method: 'DELETE',
      url: oneUrl,
    });

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');
    expect(dependencies.remove).toHaveBeenCalledExactlyOnceWith(
      context,
      edgeId,
    );
  });

  it('answers 404 for an edge that is not there, or is not an id', async () => {
    const dependencies = fakeDependencies({
      remove: vi.fn<DependencyService['remove']>(() =>
        Promise.resolve({ ok: false, reason: 'not_found' }),
      ),
    });
    const server = createServer(dependencies);

    for (const url of [oneUrl, `${addUrl}/not-an-id`]) {
      const response = await server.inject({ method: 'DELETE', url });

      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({
        error: { message: 'Dependency not found.' },
      });
    }

    expect(dependencies.remove).toHaveBeenCalledTimes(1);
  });

  it.each(['contributor', 'viewer'])(
    'lets a %s list but not add or remove',
    async (role) => {
      const dependencies = fakeDependencies();
      const server = createServer(dependencies, role);

      expect((await server.inject({ url: listUrl })).statusCode).toBe(200);
      expect(
        (await server.inject({ method: 'POST', url: addUrl, payload: body }))
          .statusCode,
      ).toBe(403);
      expect(
        (await server.inject({ method: 'DELETE', url: oneUrl })).statusCode,
      ).toBe(403);
      expect(dependencies.add).not.toHaveBeenCalled();
      expect(dependencies.remove).not.toHaveBeenCalled();
    },
  );

  it('pages the list with a cursor of direction, title, and edge id', async () => {
    const list = vi.fn<DependencyService['list']>(() =>
      Promise.resolve([listed(edgeId, 'First'), listed(from, 'Second')]),
    );
    const server = createServer(fakeDependencies({ list }));
    const first = checkpointDependencyPageSchema.parse(
      (await server.inject({ url: `${listUrl}?limit=1` })).json(),
    );

    expect(first.items.map((item) => item.checkpoint.title)).toEqual(['First']);
    expect(first.nextCursor).toBe(
      encodeCursor(['blocked_by', 'First', edgeId]),
    );
    expect(list).toHaveBeenLastCalledWith(context, to, {
      limit: 2,
      after: null,
    });

    await server.inject({ url: `${listUrl}?cursor=${first.nextCursor}` });

    expect(list).toHaveBeenLastCalledWith(context, to, {
      limit: 26,
      after: ['blocked_by', 'First', edgeId],
    });
  });

  it.each([
    ['a direction that is not one', encodeCursor(['both', 'a', edgeId])],
    ['an edge id that is not one', encodeCursor(['blocks', 'a', 'x'])],
  ])('refuses a cursor with %s', async (_, cursor) => {
    const dependencies = fakeDependencies();
    const response = await createServer(dependencies).inject({
      url: `${listUrl}?cursor=${cursor}`,
    });

    expect(response.statusCode).toBe(400);
    expect(dependencies.list).not.toHaveBeenCalled();
  });

  it('answers 404 for a checkpoint that is not there', async () => {
    const response = await createServer(
      fakeDependencies({ list: () => Promise.resolve(null) }),
    ).inject({ url: listUrl });

    expect(response.statusCode).toBe(404);
  });
});
