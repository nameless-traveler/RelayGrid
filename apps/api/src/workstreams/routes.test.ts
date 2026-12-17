import {
  workstreamPageSchema,
  workstreamResponseSchema,
} from '@relaygrid/contracts';
import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedSession, AuthPort } from '../auth/port.js';
import { encodeCursor } from '../http/pagination.js';
import type {
  MembershipRole,
  OrganizationService,
  OrganizationSummary,
} from '../organizations/port.js';
import { createApiServer } from '../server.js';

import type { Workstream, WorkstreamService } from './port.js';

const session: AuthenticatedSession = {
  user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
  session: { id: 'session-1', expiresAt: new Date('2030-01-01T00:00:00Z') },
};

const acme: OrganizationSummary = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Acme Logistics',
  slug: 'acme',
  role: 'owner',
};

const initiativeId = '22222222-2222-4222-8222-222222222222';
const colleague = '33333333-3333-4333-8333-333333333333';

const docks: Workstream = {
  id: '44444444-4444-4444-8444-444444444444',
  initiativeId,
  name: 'Docks',
  ownerUserId: null,
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  updatedAt: new Date('2026-12-01T10:00:00.000Z'),
};

const url = `/v1/orgs/acme/initiatives/${initiativeId}/workstreams`;
const oneUrl = `${url}/${docks.id}`;
const context = { userId: 'user-1', organizationId: acme.id };

// The test session's user id is not a uuid, so read the raw body here.
const ownersOf = (response: { json(): unknown }) =>
  (response.json() as { items: { ownerUserId: string | null }[] }).items.map(
    (item) => item.ownerUserId,
  );

const ownerOf = (response: { json(): unknown }) =>
  (response.json() as { workstream: { ownerUserId: string | null } }).workstream
    .ownerUserId;

function createFakeWorkstreams(overrides: Partial<WorkstreamService> = {}) {
  return {
    find: vi.fn<WorkstreamService['find']>(() => Promise.resolve(docks)),
    update: vi.fn<WorkstreamService['update']>(() =>
      Promise.resolve({ ok: true, workstream: docks }),
    ),
    create: vi.fn<WorkstreamService['create']>(() =>
      Promise.resolve({ ok: true, workstream: docks }),
    ),
    list: vi.fn<WorkstreamService['list']>(() => Promise.resolve([])),
    ...overrides,
  } satisfies WorkstreamService;
}

describe('workstream routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(
    workstreams: WorkstreamService,
    { role = 'owner', member = true } = {},
  ) {
    const organizations = {
      findForMember: vi.fn<OrganizationService['findForMember']>(() =>
        Promise.resolve(
          member ? { ...acme, role: role as MembershipRole } : null,
        ),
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
      workstreams,
    });

    servers.add(server);

    return server;
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  describe('POST /initiatives/:initiativeId/workstreams', () => {
    it('creates for the caller, in the URL initiative and organization, and answers 201', async () => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams).inject({
        method: 'POST',
        url,
        payload: { name: '  Docks  ', ownerUserId: colleague },
      });

      expect(response.statusCode).toBe(201);
      expect(workstreamResponseSchema.parse(response.json())).toEqual({
        workstream: {
          ...docks,
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      });
      // The organization is the URL's and the actor is the session's; the
      // name arrives trimmed.
      expect(workstreams.create).toHaveBeenCalledExactlyOnceWith(
        context,
        initiativeId,
        { name: 'Docks', ownerUserId: colleague },
      );
    });

    it('lets an operator create', async () => {
      const response = await createServer(createFakeWorkstreams(), {
        role: 'operator',
      }).inject({ method: 'POST', url, payload: { name: 'Docks' } });

      expect(response.statusCode).toBe(201);
    });

    it.each(['contributor', 'viewer'] as const)(
      'answers 403 to a %s without calling the service',
      async (role) => {
        const workstreams = createFakeWorkstreams();
        const response = await createServer(workstreams, { role }).inject({
          method: 'POST',
          url,
          payload: { name: 'Docks' },
        });

        expect(response.statusCode).toBe(403);
        expect(workstreams.create).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['a missing name', {}, { path: 'name', code: 'invalid_type' }],
      ['a blank name', { name: '   ' }, { path: 'name', code: 'too_small' }],
      [
        'a name over the limit',
        { name: 'x'.repeat(121) },
        { path: 'name', code: 'too_big' },
      ],
      [
        'a name with a NUL',
        { name: 'a\u0000b' },
        { path: 'name', code: 'invalid' },
      ],
      [
        'an owner that is not an id',
        { name: 'x', ownerUserId: 'ada' },
        { path: 'ownerUserId', code: 'invalid_format' },
      ],
      [
        'an id chosen by the client',
        { name: 'x', id: '55555555-5555-4555-8555-555555555555' },
        { path: '$', code: 'unrecognized_keys' },
      ],
      [
        'an initiative chosen in the body',
        { name: 'x', initiativeId },
        { path: '$', code: 'unrecognized_keys' },
      ],
    ])(
      'answers 400 with the field for %s',
      async (_, payload, expectedField) => {
        const workstreams = createFakeWorkstreams();
        const response = await createServer(workstreams).inject({
          method: 'POST',
          url,
          payload,
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
          error: { code: 'validation_failed', fields: [expectedField] },
        });
        expect(workstreams.create).not.toHaveBeenCalled();
      },
    );

    it('answers 404 for an initiative id that is not an id, before reading the body', async () => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams).inject({
        method: 'POST',
        url: '/v1/orgs/acme/initiatives/not-an-id/workstreams',
        payload: {},
      });

      expect(response.statusCode).toBe(404);
      expect(workstreams.create).not.toHaveBeenCalled();
    });

    it('answers 400 when no body is sent', async () => {
      const response = await createServer(createFakeWorkstreams()).inject({
        method: 'POST',
        url,
      });

      expect(response.statusCode).toBe(400);
    });

    it('shows the problem the service found, at its own field', async () => {
      const workstreams = createFakeWorkstreams({
        create: vi.fn(() =>
          Promise.resolve({
            ok: false as const,
            reason: 'invalid' as const,
            problems: ['owner_not_active_member'] as const,
          }),
        ),
      });
      const response = await createServer(workstreams).inject({
        method: 'POST',
        url,
        payload: { name: 'x' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: 'validation_failed',
          fields: [{ path: 'ownerUserId', code: 'not_active_member' }],
        },
      });
    });

    it.each([
      ['there is no such initiative', 'not_found'],
      ['the caller stopped being a member meanwhile', 'not_a_member'],
    ] as const)('answers 404 when %s', async (_, reason) => {
      const workstreams = createFakeWorkstreams({
        create: vi.fn(() => Promise.resolve({ ok: false as const, reason })),
      });
      const response = await createServer(workstreams).inject({
        method: 'POST',
        url,
        payload: { name: 'x' },
      });

      expect(response.statusCode).toBe(404);
    });

    it('answers 404 to a non-member without calling the service', async () => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams, {
        member: false,
      }).inject({ method: 'POST', url, payload: { name: 'x' } });

      expect(response.statusCode).toBe(404);
      expect(workstreams.create).not.toHaveBeenCalled();
    });
  });

  describe('GET /initiatives/:initiativeId/workstreams', () => {
    it.each(['owner', 'operator', 'contributor', 'viewer'] as const)(
      'lets a %s read the first page',
      async (role) => {
        const workstreams = createFakeWorkstreams({
          list: vi.fn(() => Promise.resolve([docks])),
        });
        const response = await createServer(workstreams, { role }).inject({
          method: 'GET',
          url,
        });

        expect(response.statusCode).toBe(200);
        expect(workstreamPageSchema.parse(response.json())).toMatchObject({
          items: [{ id: docks.id, initiativeId, name: 'Docks' }],
          nextCursor: null,
        });
        // One more row than the default page, to learn whether there is a next.
        expect(workstreams.list).toHaveBeenCalledExactlyOnceWith(
          context,
          initiativeId,
          { limit: 26, after: null },
        );
      },
    );

    describe('who owns it', () => {
      const mine = { ...docks, ownerUserId: 'user-1' };
      const theirs = {
        ...docks,
        id: '55555555-5555-4555-8555-555555555555',
        name: 'Theirs',
        ownerUserId: colleague,
      };
      const nobody = {
        ...docks,
        id: '66666666-6666-4666-8666-666666666666',
        name: 'Nobody',
      };
      const read = (role: MembershipRole) =>
        createServer(
          createFakeWorkstreams({
            list: vi.fn(() => Promise.resolve([mine, theirs, nobody])),
          }),
          { role },
        ).inject({ method: 'GET', url });

      it.each(['owner', 'operator'] as const)(
        'shows an %s every owner',
        async (role) => {
          expect(ownersOf(await read(role))).toEqual([
            'user-1',
            colleague,
            null,
          ]);
        },
      );

      it.each(['contributor', 'viewer'] as const)(
        "shows a %s only their own ownership, and never a colleague's id",
        async (role) => {
          const response = await read(role);

          expect(ownersOf(response)).toEqual(['user-1', null, null]);
          expect(response.body).not.toContain(colleague);
        },
      );

      it('keeps the cursor of a row whose owner is hidden', async () => {
        const response = await createServer(
          createFakeWorkstreams({
            list: vi.fn(() => Promise.resolve([theirs, nobody])),
          }),
          { role: 'viewer' },
        ).inject({ method: 'GET', url: `${url}?limit=1` });
        const page = workstreamPageSchema.parse(response.json());

        expect(page.items).toEqual([
          expect.objectContaining({ id: theirs.id, ownerUserId: null }),
        ]);
        expect(page.nextCursor).toBe(encodeCursor(['Theirs', theirs.id]));
      });
    });

    it('answers 404 when the service finds no such initiative', async () => {
      const response = await createServer(
        createFakeWorkstreams({ list: vi.fn(() => Promise.resolve(null)) }),
      ).inject({ method: 'GET', url });

      expect(response.statusCode).toBe(404);
    });

    it.each(['not-an-id', '12345', 'x%00y'])(
      'answers 404 for the initiative id %j without calling the service',
      async (id) => {
        const workstreams = createFakeWorkstreams();
        const response = await createServer(workstreams).inject({
          method: 'GET',
          url: `/v1/orgs/acme/initiatives/${id}/workstreams`,
        });

        expect(response.statusCode).toBe(404);
        expect(workstreams.list).not.toHaveBeenCalled();
      },
    );

    it('answers 404 to a non-member without calling the service', async () => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams, {
        member: false,
      }).inject({ method: 'GET', url });

      expect(response.statusCode).toBe(404);
      expect(workstreams.list).not.toHaveBeenCalled();
    });

    it('builds the next cursor from the last row shown and resumes after it', async () => {
      const second = { ...docks, id: '77777777-7777-4777-8777-777777777777' };
      const workstreams = createFakeWorkstreams({
        list: vi.fn(() => Promise.resolve([docks, second])),
      });
      const server = createServer(workstreams);
      const first = await server.inject({
        method: 'GET',
        url: `${url}?limit=1`,
      });
      const { nextCursor } = workstreamPageSchema.parse(first.json());

      expect(nextCursor).toBe(encodeCursor(['Docks', docks.id]));

      await server.inject({
        method: 'GET',
        url: `${url}?limit=1&cursor=${nextCursor}`,
      });

      expect(workstreams.list).toHaveBeenLastCalledWith(context, initiativeId, {
        limit: 2,
        after: ['Docks', docks.id],
      });
    });

    it.each([
      ['a cursor that is not a cursor', 'cursor=not-a-cursor'],
      [
        'a cursor whose id is not a uuid',
        `cursor=${encodeCursor(['Docks', 'x'])}`,
      ],
      ['a limit over the maximum', 'limit=1000'],
      ['a limit of zero', 'limit=0'],
    ])('answers 400 for %s', async (_, query) => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams).inject({
        method: 'GET',
        url: `${url}?${query}`,
      });

      expect(response.statusCode).toBe(400);
      expect(workstreams.list).not.toHaveBeenCalled();
    });
  });

  describe('GET /initiatives/:initiativeId/workstreams/:workstreamId', () => {
    it.each(['owner', 'operator', 'contributor', 'viewer'] as const)(
      'lets a %s read one',
      async (role) => {
        const workstreams = createFakeWorkstreams();
        const response = await createServer(workstreams, { role }).inject({
          method: 'GET',
          url: oneUrl,
        });

        expect(response.statusCode).toBe(200);
        expect(workstreamResponseSchema.parse(response.json())).toMatchObject({
          workstream: { id: docks.id, initiativeId, name: 'Docks' },
        });
        expect(workstreams.find).toHaveBeenCalledExactlyOnceWith(
          context,
          initiativeId,
          docks.id,
        );
      },
    );

    describe('who owns it', () => {
      const read = (role: MembershipRole, ownerUserId: string | null) =>
        createServer(
          createFakeWorkstreams({
            find: vi.fn(() => Promise.resolve({ ...docks, ownerUserId })),
          }),
          { role },
        ).inject({ method: 'GET', url: oneUrl });

      it.each(['owner', 'operator'] as const)(
        'shows an %s the owner, whoever it is',
        async (role) => {
          expect(ownerOf(await read(role, colleague))).toBe(colleague);
        },
      );

      it.each(['contributor', 'viewer'] as const)(
        'shows a %s the owner only when it is themselves',
        async (role) => {
          const theirs = await read(role, colleague);

          expect(ownerOf(await read(role, 'user-1'))).toBe('user-1');
          expect(ownerOf(theirs)).toBeNull();
          expect(theirs.body).not.toContain(colleague);
          expect(ownerOf(await read(role, null))).toBeNull();
        },
      );
    });

    it('answers 404 when there is no such workstream in the initiative', async () => {
      const response = await createServer(
        createFakeWorkstreams({ find: vi.fn(() => Promise.resolve(null)) }),
      ).inject({ method: 'GET', url: oneUrl });

      expect(response.statusCode).toBe(404);
    });

    it.each([
      [
        'an initiative id that is not an id',
        `/v1/orgs/acme/initiatives/x/workstreams/${docks.id}`,
      ],
      ['a workstream id that is not an id', `${url}/not-an-id`],
      ['a workstream id with a NUL', `${url}/x%00y`],
    ])('answers 404 for %s without calling the service', async (_, path) => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams).inject({
        method: 'GET',
        url: path,
      });

      expect(response.statusCode).toBe(404);
      expect(workstreams.find).not.toHaveBeenCalled();
    });

    it('answers 404 to a non-member without calling the service', async () => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams, {
        member: false,
      }).inject({ method: 'GET', url: oneUrl });

      expect(response.statusCode).toBe(404);
      expect(workstreams.find).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /initiatives/:initiativeId/workstreams/:workstreamId', () => {
    it('changes only what was sent, in the URL initiative, for the caller, and answers 200', async () => {
      const renamed = { ...docks, name: 'Quays' };
      const workstreams = createFakeWorkstreams({
        update: vi.fn(() => Promise.resolve({ ok: true, workstream: renamed })),
      });
      const response = await createServer(workstreams).inject({
        method: 'PATCH',
        url: oneUrl,
        payload: { name: '  Quays  ' },
      });

      expect(response.statusCode).toBe(200);
      expect(workstreamResponseSchema.parse(response.json())).toMatchObject({
        workstream: { id: docks.id, name: 'Quays' },
      });
      // The name arrives trimmed, and a field that was not sent is not there.
      expect(workstreams.update).toHaveBeenCalledExactlyOnceWith(
        context,
        initiativeId,
        docks.id,
        { name: 'Quays' },
      );
    });

    it('passes null through to clear the owner, and an owner id to set one', async () => {
      const workstreams = createFakeWorkstreams();
      const server = createServer(workstreams);

      await server.inject({
        method: 'PATCH',
        url: oneUrl,
        payload: { ownerUserId: null },
      });
      await server.inject({
        method: 'PATCH',
        url: oneUrl,
        payload: { ownerUserId: colleague },
      });

      expect(workstreams.update).toHaveBeenNthCalledWith(
        1,
        context,
        initiativeId,
        docks.id,
        { ownerUserId: null },
      );
      expect(workstreams.update).toHaveBeenNthCalledWith(
        2,
        context,
        initiativeId,
        docks.id,
        { ownerUserId: colleague },
      );
    });

    it('lets an operator change', async () => {
      const response = await createServer(createFakeWorkstreams(), {
        role: 'operator',
      }).inject({ method: 'PATCH', url: oneUrl, payload: { name: 'x' } });

      expect(response.statusCode).toBe(200);
    });

    it.each(['contributor', 'viewer'] as const)(
      'answers 403 to a %s without calling the service',
      async (role) => {
        const workstreams = createFakeWorkstreams();
        const response = await createServer(workstreams, { role }).inject({
          method: 'PATCH',
          url: oneUrl,
          payload: { name: 'x' },
        });

        expect(response.statusCode).toBe(403);
        expect(workstreams.update).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['an empty body', {}, { path: '$', code: 'invalid' }],
      ['a blank name', { name: '   ' }, { path: 'name', code: 'too_small' }],
      [
        'a name with a NUL',
        { name: 'a\u0000b' },
        { path: 'name', code: 'invalid' },
      ],
      [
        'an owner that is not an id',
        { ownerUserId: 'ada' },
        { path: 'ownerUserId', code: 'invalid_format' },
      ],
      [
        'a move to another initiative',
        { initiativeId },
        { path: '$', code: 'unrecognized_keys' },
      ],
      [
        'an id in the body',
        { id: docks.id },
        { path: '$', code: 'unrecognized_keys' },
      ],
    ])('answers 400 with the field for %s', async (_, payload, field) => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams).inject({
        method: 'PATCH',
        url: oneUrl,
        payload,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: { code: 'validation_failed', fields: [field] },
      });
      expect(workstreams.update).not.toHaveBeenCalled();
    });

    it.each([
      [
        'an initiative id that is not an id',
        `/v1/orgs/acme/initiatives/x/workstreams/${docks.id}`,
      ],
      ['a workstream id that is not an id', `${url}/not-an-id`],
    ])('answers 404 for %s, before reading the body', async (_, path) => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams).inject({
        method: 'PATCH',
        url: path,
        payload: {},
      });

      expect(response.statusCode).toBe(404);
      expect(workstreams.update).not.toHaveBeenCalled();
    });

    it('shows the problem the service found, at its own field', async () => {
      const workstreams = createFakeWorkstreams({
        update: vi.fn(() =>
          Promise.resolve({
            ok: false as const,
            reason: 'invalid' as const,
            problems: ['owner_not_active_member'] as const,
          }),
        ),
      });
      const response = await createServer(workstreams).inject({
        method: 'PATCH',
        url: oneUrl,
        payload: { ownerUserId: colleague },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: 'validation_failed',
          fields: [{ path: 'ownerUserId', code: 'not_active_member' }],
        },
      });
    });

    it.each([
      ['there is no such workstream', 'not_found'],
      ['the caller stopped being a member meanwhile', 'not_a_member'],
    ] as const)('answers 404 when %s', async (_, reason) => {
      const response = await createServer(
        createFakeWorkstreams({
          update: vi.fn(() => Promise.resolve({ ok: false as const, reason })),
        }),
      ).inject({ method: 'PATCH', url: oneUrl, payload: { name: 'x' } });

      expect(response.statusCode).toBe(404);
    });

    it('answers 404 to a non-member without calling the service', async () => {
      const workstreams = createFakeWorkstreams();
      const response = await createServer(workstreams, {
        member: false,
      }).inject({ method: 'PATCH', url: oneUrl, payload: { name: 'x' } });

      expect(response.statusCode).toBe(404);
      expect(workstreams.update).not.toHaveBeenCalled();
    });
  });
});
