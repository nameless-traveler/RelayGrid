import {
  initiativePageSchema,
  initiativeResponseSchema,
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

import type { Initiative, InitiativeService } from './port.js';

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

const launch: Initiative = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Launch',
  status: 'planned',
  startDate: null,
  dueDate: null,
  ownerUserId: null,
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  updatedAt: new Date('2026-12-01T10:00:00.000Z'),
};

const colleague = '33333333-3333-4333-8333-333333333333';

// The test session's user id is not a uuid, so read the raw body here.
const ownersOf = (response: { json(): unknown }) =>
  (response.json() as { items: { ownerUserId: string | null }[] }).items.map(
    (item) => item.ownerUserId,
  );
const ownerOf = (response: { json(): unknown }) =>
  (response.json() as { initiative: { ownerUserId: string | null } }).initiative
    .ownerUserId;

const url = '/v1/orgs/acme/initiatives';
const oneUrl = `${url}/${launch.id}`;
const context = { userId: 'user-1', organizationId: acme.id };

function createFakeInitiatives(overrides: Partial<InitiativeService> = {}) {
  return {
    create: vi.fn<InitiativeService['create']>(() =>
      Promise.resolve({ ok: true, initiative: launch }),
    ),
    list: vi.fn<InitiativeService['list']>(() => Promise.resolve([])),
    find: vi.fn<InitiativeService['find']>(() => Promise.resolve(launch)),
    update: vi.fn<InitiativeService['update']>(() =>
      Promise.resolve({ ok: true, initiative: launch }),
    ),
    ...overrides,
  } satisfies InitiativeService;
}

describe('initiative routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(
    initiatives: InitiativeService,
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
      initiatives,
      organizations,
    });

    servers.add(server);

    return server;
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  describe('POST /initiatives', () => {
    it('creates for the caller in the URL organization and answers 201', async () => {
      const initiatives = createFakeInitiatives();
      const response = await createServer(initiatives).inject({
        method: 'POST',
        url,
        payload: {
          name: '  Launch  ',
          status: 'active',
          startDate: '2026-01-01',
          dueDate: '2026-02-01',
          ownerUserId: '33333333-3333-4333-8333-333333333333',
        },
      });

      expect(response.statusCode).toBe(201);
      expect(initiativeResponseSchema.parse(response.json())).toEqual({
        initiative: {
          ...launch,
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      });
      // The organization is the URL's and the actor is the session's; the
      // name arrives trimmed.
      expect(initiatives.create).toHaveBeenCalledExactlyOnceWith(
        { userId: 'user-1', organizationId: acme.id },
        {
          name: 'Launch',
          status: 'active',
          startDate: '2026-01-01',
          dueDate: '2026-02-01',
          ownerUserId: '33333333-3333-4333-8333-333333333333',
        },
      );
    });

    it('lets an operator create', async () => {
      const response = await createServer(createFakeInitiatives(), {
        role: 'operator',
      }).inject({ method: 'POST', url, payload: { name: 'Launch' } });

      expect(response.statusCode).toBe(201);
    });

    it.each(['contributor', 'viewer'] as const)(
      'answers 403 to a %s without calling the service',
      async (role) => {
        const initiatives = createFakeInitiatives();
        const response = await createServer(initiatives, { role }).inject({
          method: 'POST',
          url,
          payload: { name: 'Launch' },
        });

        expect(response.statusCode).toBe(403);
        expect(initiatives.create).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['a missing name', {}, { path: 'name', code: 'invalid_type' }],
      ['a blank name', { name: '   ' }, { path: 'name', code: 'too_small' }],
      [
        'a name over 120 characters',
        { name: 'x'.repeat(121) },
        { path: 'name', code: 'too_big' },
      ],
      [
        'a name with a line break',
        { name: 'one\ntwo' },
        { path: 'name', code: 'invalid' },
      ],
      [
        'a name with a NUL',
        { name: 'one\u0000two' },
        { path: 'name', code: 'invalid' },
      ],
      [
        'an unknown status',
        { name: 'x', status: 'paused' },
        { path: 'status', code: 'invalid_value' },
      ],
      [
        'a date that is not on the calendar',
        { name: 'x', startDate: '2026-02-30' },
        { path: 'startDate', code: 'invalid_format' },
      ],
      [
        'infinity as a date',
        { name: 'x', dueDate: 'infinity' },
        { path: 'dueDate', code: 'invalid_format' },
      ],
      [
        'a date with a time',
        { name: 'x', dueDate: '2026-02-01T00:00:00Z' },
        { path: 'dueDate', code: 'invalid_format' },
      ],
      [
        'a date far in the future',
        { name: 'x', dueDate: '2101-01-01' },
        { path: 'dueDate', code: 'invalid' },
      ],
      [
        'an owner that is not an id',
        { name: 'x', ownerUserId: 'ada' },
        { path: 'ownerUserId', code: 'invalid_format' },
      ],
      [
        'an id chosen by the client',
        { name: 'x', id: '44444444-4444-4444-8444-444444444444' },
        { path: '$', code: 'unrecognized_keys' },
      ],
    ])(
      'answers 400 with the field for %s',
      async (_, payload, expectedField) => {
        const initiatives = createFakeInitiatives();
        const response = await createServer(initiatives).inject({
          method: 'POST',
          url,
          payload,
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
          error: { code: 'validation_failed', fields: [expectedField] },
        });
        expect(initiatives.create).not.toHaveBeenCalled();
      },
    );

    it('answers 400 when no body is sent', async () => {
      const response = await createServer(createFakeInitiatives()).inject({
        method: 'POST',
        url,
      });

      expect(response.statusCode).toBe(400);
    });

    it('shows the problems the service found, each at its own field', async () => {
      const initiatives = createFakeInitiatives({
        create: vi.fn(() =>
          Promise.resolve({
            ok: false as const,
            reason: 'invalid' as const,
            problems: [
              'owner_not_active_member',
              'dates_out_of_order',
            ] as const,
          }),
        ),
      });
      const response = await createServer(initiatives).inject({
        method: 'POST',
        url,
        payload: { name: 'x' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: 'validation_failed',
          fields: [
            { path: 'ownerUserId', code: 'not_active_member' },
            { path: 'dueDate', code: 'before_start_date' },
          ],
        },
      });
    });

    it('answers 404 when the caller stopped being a member meanwhile', async () => {
      const initiatives = createFakeInitiatives({
        create: vi.fn(() =>
          Promise.resolve({
            ok: false as const,
            reason: 'not_a_member' as const,
          }),
        ),
      });
      const response = await createServer(initiatives).inject({
        method: 'POST',
        url,
        payload: { name: 'x' },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('GET /initiatives', () => {
    it.each(['owner', 'operator', 'contributor', 'viewer'] as const)(
      'lets a %s read the first page',
      async (role) => {
        const initiatives = createFakeInitiatives({
          list: vi.fn(() => Promise.resolve([launch])),
        });
        const response = await createServer(initiatives, { role }).inject({
          method: 'GET',
          url,
        });

        expect(response.statusCode).toBe(200);
        expect(initiativePageSchema.parse(response.json())).toMatchObject({
          items: [{ id: launch.id, name: 'Launch' }],
          nextCursor: null,
        });
        // One more row than the default page, to learn whether there is a next.
        expect(initiatives.list).toHaveBeenCalledExactlyOnceWith(
          { userId: 'user-1', organizationId: acme.id },
          { limit: 26, after: null },
        );
      },
    );

    describe('who owns it', () => {
      const mine = { ...launch, ownerUserId: 'user-1' };
      const theirs = {
        ...launch,
        id: '55555555-5555-4555-8555-555555555555',
        name: 'Theirs',
        ownerUserId: colleague,
      };
      const nobody = {
        ...launch,
        id: '66666666-6666-4666-8666-666666666666',
        name: 'Nobody',
      };
      const owners = async (role: MembershipRole) => {
        const response = await createServer(
          createFakeInitiatives({
            list: vi.fn(() => Promise.resolve([mine, theirs, nobody])),
          }),
          { role },
        ).inject({ method: 'GET', url });

        return response;
      };

      it.each(['owner', 'operator'] as const)(
        'shows an %s every owner',
        async (role) => {
          expect(ownersOf(await owners(role))).toEqual([
            'user-1',
            colleague,
            null,
          ]);
        },
      );

      it.each(['contributor', 'viewer'] as const)(
        "shows a %s only their own ownership, and never a colleague's id",
        async (role) => {
          const response = await owners(role);

          expect(ownersOf(response)).toEqual(['user-1', null, null]);
          expect(response.body).not.toContain(colleague);
        },
      );

      it('keeps the cursor of a row whose owner is hidden', async () => {
        const initiatives = createFakeInitiatives({
          list: vi.fn(() => Promise.resolve([theirs, nobody])),
        });
        const response = await createServer(initiatives, {
          role: 'viewer',
        }).inject({ method: 'GET', url: `${url}?limit=1` });
        const page = initiativePageSchema.parse(response.json());

        expect(page.items).toEqual([
          expect.objectContaining({ id: theirs.id, ownerUserId: null }),
        ]);
        expect(page.nextCursor).toBe(encodeCursor(['Theirs', theirs.id]));
      });
    });

    it('answers 404 to a non-member without calling the service', async () => {
      const initiatives = createFakeInitiatives();
      const response = await createServer(initiatives, {
        member: false,
      }).inject({ method: 'GET', url });

      expect(response.statusCode).toBe(404);
      expect(initiatives.list).not.toHaveBeenCalled();
    });

    it('builds the next cursor from the last row shown and resumes after it', async () => {
      const second = { ...launch, id: '55555555-5555-4555-8555-555555555555' };
      const initiatives = createFakeInitiatives({
        list: vi.fn(() => Promise.resolve([launch, second])),
      });
      const server = createServer(initiatives);
      const first = await server.inject({
        method: 'GET',
        url: `${url}?limit=1`,
      });
      const { nextCursor } = initiativePageSchema.parse(first.json());

      expect(nextCursor).toBe(encodeCursor(['Launch', launch.id]));

      await server.inject({
        method: 'GET',
        url: `${url}?limit=1&cursor=${nextCursor}`,
      });

      expect(initiatives.list).toHaveBeenLastCalledWith(
        { userId: 'user-1', organizationId: acme.id },
        { limit: 2, after: ['Launch', launch.id] },
      );
    });

    it.each([
      ['not a cursor at all', 'not-a-cursor'],
      ['an id that is not a uuid', encodeCursor(['Launch', 'not-a-uuid'])],
      ['a name with a NUL', encodeCursor(['a\u0000b', launch.id])],
      ['a key of the wrong shape', encodeCursor(['Launch'])],
    ])('answers 400 for a cursor that is %s', async (_, cursor) => {
      const initiatives = createFakeInitiatives();
      const response = await createServer(initiatives).inject({
        method: 'GET',
        url: `${url}?cursor=${cursor}`,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: 'validation_failed',
          fields: [{ path: 'cursor', code: 'invalid_cursor' }],
        },
      });
      expect(initiatives.list).not.toHaveBeenCalled();
    });
  });

  describe('GET /initiatives/:initiativeId', () => {
    it.each(['owner', 'operator', 'contributor', 'viewer'] as const)(
      'lets a %s read one initiative',
      async (role) => {
        const initiatives = createFakeInitiatives();
        const response = await createServer(initiatives, { role }).inject({
          method: 'GET',
          url: oneUrl,
        });

        expect(response.statusCode).toBe(200);
        expect(initiativeResponseSchema.parse(response.json())).toMatchObject({
          initiative: { id: launch.id, name: 'Launch' },
        });
        expect(initiatives.find).toHaveBeenCalledExactlyOnceWith(
          context,
          launch.id,
        );
      },
    );

    describe('who owns it', () => {
      const read = async (role: MembershipRole, ownerUserId: string | null) =>
        createServer(
          createFakeInitiatives({
            find: vi.fn(() => Promise.resolve({ ...launch, ownerUserId })),
          }),
          { role },
        ).inject({ method: 'GET', url: oneUrl });

      it.each(['owner', 'operator'] as const)(
        'shows an %s the owner, whoever it is',
        async (role) => {
          const response = await read(role, colleague);

          expect(ownerOf(response)).toBe(colleague);
        },
      );

      it.each(['contributor', 'viewer'] as const)(
        'shows a %s the owner only when it is themselves',
        async (role) => {
          const mine = await read(role, 'user-1');
          const theirs = await read(role, colleague);
          const nobody = await read(role, null);

          expect(ownerOf(mine)).toBe('user-1');
          expect(ownerOf(theirs)).toBeNull();
          expect(theirs.body).not.toContain(colleague);
          expect(ownerOf(nobody)).toBeNull();
        },
      );
    });

    it('answers 404 when there is no such initiative in the organization', async () => {
      const response = await createServer(
        createFakeInitiatives({ find: vi.fn(() => Promise.resolve(null)) }),
      ).inject({ method: 'GET', url: oneUrl });

      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ error: { code: 'not_found' } });
    });

    it.each(['not-an-id', '12345', 'x%00y'])(
      'answers 404 for the id %s without calling the service',
      async (id) => {
        const initiatives = createFakeInitiatives();
        const response = await createServer(initiatives).inject({
          method: 'GET',
          url: `${url}/${id}`,
        });

        expect(response.statusCode).toBe(404);
        expect(initiatives.find).not.toHaveBeenCalled();
      },
    );

    it('answers 404 to a non-member without calling the service', async () => {
      const initiatives = createFakeInitiatives();
      const response = await createServer(initiatives, {
        member: false,
      }).inject({ method: 'GET', url: oneUrl });

      expect(response.statusCode).toBe(404);
      expect(initiatives.find).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /initiatives/:initiativeId', () => {
    const renamed = { ...launch, name: 'Launch v2' };

    it('changes only what is sent, for the caller in the URL organization', async () => {
      const initiatives = createFakeInitiatives({
        update: vi.fn(() => Promise.resolve({ ok: true, initiative: renamed })),
      });
      const response = await createServer(initiatives).inject({
        method: 'PATCH',
        url: oneUrl,
        payload: { name: '  Launch v2  ', status: 'active' },
      });

      expect(response.statusCode).toBe(200);
      expect(initiativeResponseSchema.parse(response.json())).toMatchObject({
        initiative: { id: launch.id, name: 'Launch v2' },
      });
      // Fields not sent are not in the changes; the name arrives trimmed.
      expect(initiatives.update).toHaveBeenCalledExactlyOnceWith(
        context,
        launch.id,
        { name: 'Launch v2', status: 'active' },
      );
    });

    it('passes null through, so a date or the owner can be cleared', async () => {
      const initiatives = createFakeInitiatives();
      const response = await createServer(initiatives).inject({
        method: 'PATCH',
        url: oneUrl,
        payload: { startDate: null, dueDate: null, ownerUserId: null },
      });

      expect(response.statusCode).toBe(200);
      expect(initiatives.update).toHaveBeenCalledExactlyOnceWith(
        context,
        launch.id,
        { startDate: null, dueDate: null, ownerUserId: null },
      );
    });

    it('lets an operator change', async () => {
      const response = await createServer(createFakeInitiatives(), {
        role: 'operator',
      }).inject({ method: 'PATCH', url: oneUrl, payload: { name: 'x' } });

      expect(response.statusCode).toBe(200);
    });

    it.each(['contributor', 'viewer'] as const)(
      'answers 403 to a %s without calling the service',
      async (role) => {
        const initiatives = createFakeInitiatives();
        const response = await createServer(initiatives, { role }).inject({
          method: 'PATCH',
          url: oneUrl,
          payload: { name: 'x' },
        });

        expect(response.statusCode).toBe(403);
        expect(initiatives.update).not.toHaveBeenCalled();
      },
    );

    it('answers 404 to a non-member without calling the service', async () => {
      const initiatives = createFakeInitiatives();
      const response = await createServer(initiatives, {
        member: false,
      }).inject({ method: 'PATCH', url: oneUrl, payload: { name: 'x' } });

      expect(response.statusCode).toBe(404);
      expect(initiatives.update).not.toHaveBeenCalled();
    });

    it('answers 404 for an id that is not an id, before reading the body', async () => {
      const initiatives = createFakeInitiatives();
      const response = await createServer(initiatives).inject({
        method: 'PATCH',
        url: `${url}/not-an-id`,
        payload: {},
      });

      expect(response.statusCode).toBe(404);
      expect(initiatives.update).not.toHaveBeenCalled();
    });

    it.each([
      ['an empty body', {}, { path: '$', code: 'invalid' }],
      ['a null name', { name: null }, { path: 'name', code: 'invalid_type' }],
      ['a blank name', { name: ' ' }, { path: 'name', code: 'too_small' }],
      [
        'a name with a NUL',
        { name: 'a\u0000b' },
        { path: 'name', code: 'invalid' },
      ],
      [
        'a null status',
        { status: null },
        { path: 'status', code: 'invalid_value' },
      ],
      [
        'an unknown status',
        { status: 'paused' },
        { path: 'status', code: 'invalid_value' },
      ],
      [
        'a date that is not on the calendar',
        { dueDate: '2026-02-30' },
        { path: 'dueDate', code: 'invalid_format' },
      ],
      [
        'an owner that is not an id',
        { ownerUserId: 'ada' },
        { path: 'ownerUserId', code: 'invalid_format' },
      ],
      [
        'an id chosen by the client',
        { id: '44444444-4444-4444-8444-444444444444' },
        { path: '$', code: 'unrecognized_keys' },
      ],
      [
        'an organization chosen by the client',
        { name: 'x', organizationId: acme.id },
        { path: 'organizationId', code: 'not_allowed' },
      ],
      [
        'a field the client may not set',
        { name: 'x', createdAt: '2020-01-01T00:00:00.000Z' },
        { path: '$', code: 'unrecognized_keys' },
      ],
    ])(
      'answers 400 with the field for %s',
      async (_, payload, expectedField) => {
        const initiatives = createFakeInitiatives();
        const response = await createServer(initiatives).inject({
          method: 'PATCH',
          url: oneUrl,
          payload,
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
          error: { code: 'validation_failed', fields: [expectedField] },
        });
        expect(initiatives.update).not.toHaveBeenCalled();
      },
    );

    it('shows the problems the service found, each at its own field', async () => {
      const initiatives = createFakeInitiatives({
        update: vi.fn(() =>
          Promise.resolve({
            ok: false as const,
            reason: 'invalid' as const,
            problems: [
              'owner_not_active_member',
              'dates_out_of_order',
            ] as const,
          }),
        ),
      });
      const response = await createServer(initiatives).inject({
        method: 'PATCH',
        url: oneUrl,
        payload: { dueDate: '2026-01-01' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: 'validation_failed',
          fields: [
            { path: 'ownerUserId', code: 'not_active_member' },
            { path: 'dueDate', code: 'before_start_date' },
          ],
        },
      });
    });

    it.each([
      ['not_found', 'Initiative not found.'],
      ['not_a_member', 'Organization not found.'],
    ] as const)(
      'answers 404 when the service says %s',
      async (reason, message) => {
        const response = await createServer(
          createFakeInitiatives({
            update: vi.fn(() =>
              Promise.resolve({ ok: false as const, reason }),
            ),
          }),
        ).inject({ method: 'PATCH', url: oneUrl, payload: { name: 'x' } });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({
          error: { code: 'not_found', message },
        });
      },
    );
  });
});
