import {
  checkpointPageSchema,
  checkpointResponseSchema,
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

import type { Checkpoint, CheckpointService } from './port.js';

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
const workstreamId = '33333333-3333-4333-8333-333333333333';
const colleague = '44444444-4444-4444-8444-444444444444';
const other = '55555555-5555-4555-8555-555555555555';

const berth: Checkpoint = {
  id: '66666666-6666-4666-8666-666666666666',
  workstreamId,
  initiativeId,
  title: 'Berth ready',
  status: 'not_started',
  dueDate: '2027-03-01',
  completedAt: null,
  assigneeUserIds: [],
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  updatedAt: new Date('2026-12-01T10:00:00.000Z'),
};

const listUrl = `/v1/orgs/acme/initiatives/${initiativeId}/workstreams/${workstreamId}/checkpoints`;
const oneUrl = `/v1/orgs/acme/checkpoints/${berth.id}`;
const context = { userId: 'user-1', organizationId: acme.id };
const commands = ['start', 'complete', 'reopen', 'cancel'] as const;

// The test session's user id is not a uuid, so read the raw body here.
const assigneesOfPage = (response: { json(): unknown }) =>
  (response.json() as { items: { assigneeUserIds: string[] }[] }).items.map(
    (item) => item.assigneeUserIds,
  );

const assigneesOfOne = (response: { json(): unknown }) =>
  (response.json() as { checkpoint: { assigneeUserIds: string[] } }).checkpoint
    .assigneeUserIds;

function createFakeCheckpoints(overrides: Partial<CheckpointService> = {}) {
  return {
    find: vi.fn<CheckpointService['find']>(() => Promise.resolve(berth)),
    update: vi.fn<CheckpointService['update']>(() =>
      Promise.resolve({ ok: true, checkpoint: berth }),
    ),
    create: vi.fn<CheckpointService['create']>(() =>
      Promise.resolve({ ok: true, checkpoint: berth }),
    ),
    command: vi.fn<CheckpointService['command']>(() =>
      Promise.resolve({ ok: true, checkpoint: berth }),
    ),
    list: vi.fn<CheckpointService['list']>(() => Promise.resolve([])),
    ...overrides,
  } satisfies CheckpointService;
}

describe('checkpoint routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(
    checkpoints: CheckpointService,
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
      checkpoints,
    });

    servers.add(server);

    return server;
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  describe('POST /initiatives/:initiativeId/workstreams/:workstreamId/checkpoints', () => {
    it('creates for the caller, in the URL workstream and organization, and answers 201', async () => {
      const checkpoints = createFakeCheckpoints();
      const response = await createServer(checkpoints).inject({
        method: 'POST',
        url: listUrl,
        payload: {
          title: '  Berth ready  ',
          dueDate: '2027-03-01',
          assigneeUserIds: [colleague],
        },
      });

      expect(response.statusCode).toBe(201);
      expect(checkpointResponseSchema.parse(response.json())).toEqual({
        checkpoint: {
          ...berth,
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      });
      // The organization is the URL's and the actor is the session's; the
      // title arrives trimmed.
      expect(checkpoints.create).toHaveBeenCalledExactlyOnceWith(
        context,
        initiativeId,
        workstreamId,
        {
          title: 'Berth ready',
          dueDate: '2027-03-01',
          assigneeUserIds: [colleague],
        },
      );
    });

    it('lets an operator create', async () => {
      const response = await createServer(createFakeCheckpoints(), {
        role: 'operator',
      }).inject({ method: 'POST', url: listUrl, payload: { title: 'x' } });

      expect(response.statusCode).toBe(201);
    });

    it.each(['contributor', 'viewer'] as const)(
      'answers 403 to a %s without calling the service',
      async (role) => {
        const checkpoints = createFakeCheckpoints();
        const response = await createServer(checkpoints, { role }).inject({
          method: 'POST',
          url: listUrl,
          payload: { title: 'x' },
        });

        expect(response.statusCode).toBe(403);
        expect(checkpoints.create).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['a missing title', {}, { path: 'title', code: 'invalid_type' }],
      ['a blank title', { title: '   ' }, { path: 'title', code: 'too_small' }],
      [
        'a title over the limit',
        { title: 'x'.repeat(121) },
        { path: 'title', code: 'too_big' },
      ],
      [
        'a title with a NUL',
        { title: 'a\u0000b' },
        { path: 'title', code: 'invalid' },
      ],
      [
        'a due date that is not a date',
        { title: 'x', dueDate: '2027-02-30' },
        { path: 'dueDate', code: 'invalid_format' },
      ],
      [
        'an assignee that is not an id',
        { title: 'x', assigneeUserIds: ['ada'] },
        { path: 'assigneeUserIds.0', code: 'invalid_format' },
      ],
      [
        'an id chosen by the client',
        { title: 'x', id: other },
        { path: '$', code: 'unrecognized_keys' },
      ],
      [
        'a status chosen by the client',
        { title: 'x', status: 'completed' },
        { path: '$', code: 'unrecognized_keys' },
      ],
      [
        'a workstream chosen in the body',
        { title: 'x', workstreamId },
        { path: '$', code: 'unrecognized_keys' },
      ],
    ])(
      'answers 400 with the field for %s',
      async (_, payload, expectedField) => {
        const checkpoints = createFakeCheckpoints();
        const response = await createServer(checkpoints).inject({
          method: 'POST',
          url: listUrl,
          payload,
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
          error: { code: 'validation_failed', fields: [expectedField] },
        });
        expect(checkpoints.create).not.toHaveBeenCalled();
      },
    );

    it.each([
      [
        'the initiative',
        `/v1/orgs/acme/initiatives/not-an-id/workstreams/${workstreamId}/checkpoints`,
      ],
      [
        'the workstream',
        `/v1/orgs/acme/initiatives/${initiativeId}/workstreams/not-an-id/checkpoints`,
      ],
    ])(
      'answers 404 for an id of %s that is not an id, before reading the body',
      async (_, url) => {
        const checkpoints = createFakeCheckpoints();
        const response = await createServer(checkpoints).inject({
          method: 'POST',
          url,
          payload: {},
        });

        expect(response.statusCode).toBe(404);
        expect(checkpoints.create).not.toHaveBeenCalled();
      },
    );

    it('shows the problem the service found, at its own field', async () => {
      const checkpoints = createFakeCheckpoints({
        create: vi.fn(() =>
          Promise.resolve({
            ok: false as const,
            reason: 'invalid' as const,
            problems: ['assignee_not_active_member'] as const,
          }),
        ),
      });
      const response = await createServer(checkpoints).inject({
        method: 'POST',
        url: listUrl,
        payload: { title: 'x', assigneeUserIds: [colleague] },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: 'validation_failed',
          fields: [{ path: 'assigneeUserIds', code: 'not_active_member' }],
        },
      });
    });

    it.each([
      ['there is no such workstream', 'not_found'],
      ['the caller stopped being a member meanwhile', 'not_a_member'],
    ] as const)('answers 404 when %s', async (_, reason) => {
      const checkpoints = createFakeCheckpoints({
        create: vi.fn(() => Promise.resolve({ ok: false as const, reason })),
      });
      const response = await createServer(checkpoints).inject({
        method: 'POST',
        url: listUrl,
        payload: { title: 'x' },
      });

      expect(response.statusCode).toBe(404);
    });

    it('answers 404 to a non-member without calling the service', async () => {
      const checkpoints = createFakeCheckpoints();
      const response = await createServer(checkpoints, {
        member: false,
      }).inject({ method: 'POST', url: listUrl, payload: { title: 'x' } });

      expect(response.statusCode).toBe(404);
      expect(checkpoints.create).not.toHaveBeenCalled();
    });
  });

  describe('GET /initiatives/:initiativeId/workstreams/:workstreamId/checkpoints', () => {
    it.each(['owner', 'operator', 'contributor', 'viewer'] as const)(
      'lets a %s read the first page',
      async (role) => {
        const checkpoints = createFakeCheckpoints({
          list: vi.fn(() => Promise.resolve([berth])),
        });
        const response = await createServer(checkpoints, { role }).inject({
          method: 'GET',
          url: listUrl,
        });

        expect(response.statusCode).toBe(200);
        expect(checkpointPageSchema.parse(response.json())).toMatchObject({
          items: [{ id: berth.id, workstreamId, initiativeId }],
          nextCursor: null,
        });
        // One more row than the default page, to learn whether there is a next.
        expect(checkpoints.list).toHaveBeenCalledExactlyOnceWith(
          context,
          initiativeId,
          workstreamId,
          { limit: 26, after: null },
        );
      },
    );

    describe('who is assigned', () => {
      const mine = { ...berth, assigneeUserIds: ['user-1', colleague] };
      const theirs = {
        ...berth,
        id: '77777777-7777-4777-8777-777777777777',
        title: 'Theirs',
        assigneeUserIds: [colleague, other],
      };
      const nobody = {
        ...berth,
        id: '88888888-8888-4888-8888-888888888888',
        title: 'Nobody',
      };
      const read = (role: MembershipRole) =>
        createServer(
          createFakeCheckpoints({
            list: vi.fn(() => Promise.resolve([mine, theirs, nobody])),
          }),
          { role },
        ).inject({ method: 'GET', url: listUrl });

      it.each(['owner', 'operator'] as const)(
        'shows an %s every assignee',
        async (role) => {
          expect(assigneesOfPage(await read(role))).toEqual([
            ['user-1', colleague],
            [colleague, other],
            [],
          ]);
        },
      );

      it.each(['contributor', 'viewer'] as const)(
        "shows a %s only themselves, and never a colleague's id",
        async (role) => {
          const response = await read(role);

          expect(assigneesOfPage(response)).toEqual([['user-1'], [], []]);
          expect(response.body).not.toContain(colleague);
          expect(response.body).not.toContain(other);
        },
      );

      it('keeps the cursor of a row whose assignees are hidden', async () => {
        const response = await createServer(
          createFakeCheckpoints({
            list: vi.fn(() => Promise.resolve([theirs, nobody])),
          }),
          { role: 'viewer' },
        ).inject({ method: 'GET', url: `${listUrl}?limit=1` });
        const page = checkpointPageSchema.parse(response.json());

        expect(page.items).toEqual([
          expect.objectContaining({ id: theirs.id, assigneeUserIds: [] }),
        ]);
        expect(page.nextCursor).toBe(
          encodeCursor(['2027-03-01', 'Theirs', theirs.id]),
        );
      });
    });

    it('answers 404 when the service finds no such workstream', async () => {
      const response = await createServer(
        createFakeCheckpoints({ list: vi.fn(() => Promise.resolve(null)) }),
      ).inject({ method: 'GET', url: listUrl });

      expect(response.statusCode).toBe(404);
    });

    it.each(['not-an-id', '12345', 'x%00y'])(
      'answers 404 for the workstream id %j without calling the service',
      async (id) => {
        const checkpoints = createFakeCheckpoints();
        const response = await createServer(checkpoints).inject({
          method: 'GET',
          url: `/v1/orgs/acme/initiatives/${initiativeId}/workstreams/${id}/checkpoints`,
        });

        expect(response.statusCode).toBe(404);
        expect(checkpoints.list).not.toHaveBeenCalled();
      },
    );

    it('answers 404 to a non-member without calling the service', async () => {
      const checkpoints = createFakeCheckpoints();
      const response = await createServer(checkpoints, {
        member: false,
      }).inject({ method: 'GET', url: listUrl });

      expect(response.statusCode).toBe(404);
      expect(checkpoints.list).not.toHaveBeenCalled();
    });

    it('sorts a checkpoint with no due date after every real date in the cursor', async () => {
      const undated = { ...berth, dueDate: null };
      const response = await createServer(
        createFakeCheckpoints({
          list: vi.fn(() => Promise.resolve([undated, berth])),
        }),
      ).inject({ method: 'GET', url: `${listUrl}?limit=1` });
      const page = checkpointPageSchema.parse(response.json());

      expect(page.nextCursor).toBe(
        encodeCursor(['9999-12-31', undated.title, undated.id]),
      );
    });

    it('builds the next cursor from the last row shown and resumes after it', async () => {
      const second = { ...berth, id: '99999999-9999-4999-8999-999999999999' };
      const checkpoints = createFakeCheckpoints({
        list: vi.fn(() => Promise.resolve([berth, second])),
      });
      const server = createServer(checkpoints);
      const first = await server.inject({
        method: 'GET',
        url: `${listUrl}?limit=1`,
      });
      const { nextCursor } = checkpointPageSchema.parse(first.json());

      expect(nextCursor).toBe(
        encodeCursor(['2027-03-01', 'Berth ready', berth.id]),
      );

      await server.inject({
        method: 'GET',
        url: `${listUrl}?limit=1&cursor=${nextCursor}`,
      });

      expect(checkpoints.list).toHaveBeenLastCalledWith(
        context,
        initiativeId,
        workstreamId,
        { limit: 2, after: ['2027-03-01', 'Berth ready', berth.id] },
      );
    });

    it.each([
      ['a cursor of the wrong shape', encodeCursor(['x'])],
      ['a due date that is not a date', encodeCursor(['soon', 'x', berth.id])],
      [
        'a date that does not exist',
        encodeCursor(['2027-02-30', 'x', berth.id]),
      ],
      ['an id that is not an id', encodeCursor(['2027-03-01', 'x', 'nope'])],
      ['a number as the title', encodeCursor(['2027-03-01', 5, berth.id])],
      ['text that is not a cursor', 'not-a-cursor'],
    ])('answers 400 for %s without calling the service', async (_, cursor) => {
      const checkpoints = createFakeCheckpoints();
      const response = await createServer(checkpoints).inject({
        method: 'GET',
        url: `${listUrl}?cursor=${encodeURIComponent(cursor)}`,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: 'validation_failed',
          fields: [{ path: 'cursor', code: 'invalid_cursor' }],
        },
      });
      expect(checkpoints.list).not.toHaveBeenCalled();
    });
  });

  describe('GET /checkpoints/:checkpointId', () => {
    it.each(['owner', 'operator', 'contributor', 'viewer'] as const)(
      'lets a %s read a checkpoint',
      async (role) => {
        const checkpoints = createFakeCheckpoints();
        const response = await createServer(checkpoints, { role }).inject({
          method: 'GET',
          url: oneUrl,
        });

        expect(response.statusCode).toBe(200);
        expect(checkpointResponseSchema.parse(response.json())).toMatchObject({
          checkpoint: { id: berth.id, title: 'Berth ready' },
        });
        expect(checkpoints.find).toHaveBeenCalledExactlyOnceWith(
          context,
          berth.id,
        );
      },
    );

    it('shows an owner every assignee, and a viewer only themselves', async () => {
      const crowded = createFakeCheckpoints({
        find: vi.fn(() =>
          Promise.resolve({
            ...berth,
            assigneeUserIds: ['user-1', colleague],
          }),
        ),
      });
      const notMine = createFakeCheckpoints({
        find: vi.fn(() =>
          Promise.resolve({ ...berth, assigneeUserIds: [colleague] }),
        ),
      });
      const get = (service: CheckpointService, role: MembershipRole) =>
        createServer(service, { role }).inject({ method: 'GET', url: oneUrl });

      expect(assigneesOfOne(await get(crowded, 'operator'))).toEqual([
        'user-1',
        colleague,
      ]);
      expect(assigneesOfOne(await get(crowded, 'viewer'))).toEqual(['user-1']);

      const hidden = await get(notMine, 'contributor');

      expect(assigneesOfOne(hidden)).toEqual([]);
      expect(hidden.body).not.toContain(colleague);
    });

    it('answers 404 when there is no such checkpoint', async () => {
      const response = await createServer(
        createFakeCheckpoints({ find: vi.fn(() => Promise.resolve(null)) }),
      ).inject({ method: 'GET', url: oneUrl });

      expect(response.statusCode).toBe(404);
    });

    it.each(['not-an-id', '12345', 'x%00y'])(
      'answers 404 for the id %j without calling the service',
      async (id) => {
        const checkpoints = createFakeCheckpoints();
        const response = await createServer(checkpoints).inject({
          method: 'GET',
          url: `/v1/orgs/acme/checkpoints/${id}`,
        });

        expect(response.statusCode).toBe(404);
        expect(checkpoints.find).not.toHaveBeenCalled();
      },
    );

    it('answers 404 to a non-member without calling the service', async () => {
      const checkpoints = createFakeCheckpoints();
      const response = await createServer(checkpoints, {
        member: false,
      }).inject({ method: 'GET', url: oneUrl });

      expect(response.statusCode).toBe(404);
      expect(checkpoints.find).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /checkpoints/:checkpointId', () => {
    it('changes what the body names, for the caller, and shows every assignee', async () => {
      const checkpoints = createFakeCheckpoints({
        update: vi.fn(() =>
          Promise.resolve({
            ok: true as const,
            checkpoint: { ...berth, assigneeUserIds: [colleague] },
          }),
        ),
      });
      const response = await createServer(checkpoints, {
        role: 'operator',
      }).inject({
        method: 'PATCH',
        url: oneUrl,
        payload: {
          title: '  Quay ready ',
          dueDate: null,
          assigneeUserIds: [colleague],
        },
      });

      expect(response.statusCode).toBe(200);
      expect(assigneesOfOne(response)).toEqual([colleague]);
      expect(checkpoints.update).toHaveBeenCalledExactlyOnceWith(
        context,
        berth.id,
        {
          title: 'Quay ready',
          dueDate: null,
          assigneeUserIds: [colleague],
          maxAssignees: 25,
        },
      );
    });

    it('answers 409 naming what someone else changed, and 400 to a merged list over the limit', async () => {
      const update = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          reason: 'changed_elsewhere',
          fields: ['title'],
        })
        .mockResolvedValueOnce({
          ok: false,
          reason: 'invalid',
          problems: ['too_many_assignees'],
        });
      const server = createServer(createFakeCheckpoints({ update }), {
        role: 'owner',
      });
      const patch = () =>
        server.inject({
          method: 'PATCH',
          url: oneUrl,
          payload: { title: 'Mine', expected: { title: 'Old' } },
        });

      const clash = await patch();
      expect(clash.statusCode).toBe(409);
      expect(clash.json()).toMatchObject({
        error: {
          code: 'changed_elsewhere',
          fields: [{ path: 'title', code: 'changed_elsewhere' }],
        },
      });

      const over = await patch();
      expect(over.statusCode).toBe(400);
      expect(over.json()).toMatchObject({
        error: { fields: [{ path: 'assigneeUserIds', code: 'too_big' }] },
      });
    });

    it.each(['contributor', 'viewer'] as const)(
      'answers 403 to a %s without calling the service',
      async (role) => {
        const checkpoints = createFakeCheckpoints();
        const response = await createServer(checkpoints, { role }).inject({
          method: 'PATCH',
          url: oneUrl,
          payload: { title: 'x' },
        });

        expect(response.statusCode).toBe(403);
        expect(checkpoints.update).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['an empty body', {}, { path: '$', code: 'invalid' }],
      ['a blank title', { title: ' ' }, { path: 'title', code: 'too_small' }],
      [
        'a status',
        { status: 'completed' },
        { path: '$', code: 'unrecognized_keys' },
      ],
      [
        'a workstream',
        { workstreamId },
        { path: '$', code: 'unrecognized_keys' },
      ],
      ['an id', { id: other }, { path: '$', code: 'unrecognized_keys' }],
    ])('answers 400 for %s', async (_, payload, expectedField) => {
      const checkpoints = createFakeCheckpoints();
      const response = await createServer(checkpoints).inject({
        method: 'PATCH',
        url: oneUrl,
        payload,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: { code: 'validation_failed', fields: [expectedField] },
      });
      expect(checkpoints.update).not.toHaveBeenCalled();
    });

    it('answers 404 for an id that is not an id, before reading the body', async () => {
      const checkpoints = createFakeCheckpoints();
      const response = await createServer(checkpoints).inject({
        method: 'PATCH',
        url: '/v1/orgs/acme/checkpoints/not-an-id',
        payload: {},
      });

      expect(response.statusCode).toBe(404);
      expect(checkpoints.update).not.toHaveBeenCalled();
    });

    it('shows the problem the service found, at its own field', async () => {
      const response = await createServer(
        createFakeCheckpoints({
          update: vi.fn(() =>
            Promise.resolve({
              ok: false as const,
              reason: 'invalid' as const,
              problems: ['assignee_not_active_member'] as const,
            }),
          ),
        }),
      ).inject({
        method: 'PATCH',
        url: oneUrl,
        payload: { assigneeUserIds: [colleague] },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          fields: [{ path: 'assigneeUserIds', code: 'not_active_member' }],
        },
      });
    });

    it.each(['not_found', 'not_a_member'] as const)(
      'answers 404 when the service says %s',
      async (reason) => {
        const response = await createServer(
          createFakeCheckpoints({
            update: vi.fn(() =>
              Promise.resolve({ ok: false as const, reason }),
            ),
          }),
        ).inject({ method: 'PATCH', url: oneUrl, payload: { title: 'x' } });

        expect(response.statusCode).toBe(404);
      },
    );
  });

  describe.each(commands)('POST /checkpoints/:checkpointId/%s', (command) => {
    const commandUrl = `${oneUrl}/${command}`;

    it('applies the command for the caller, with no body, and answers 200', async () => {
      const checkpoints = createFakeCheckpoints({
        command: vi.fn(() =>
          Promise.resolve({
            ok: true as const,
            checkpoint: { ...berth, assigneeUserIds: [colleague] },
          }),
        ),
      });
      const response = await createServer(checkpoints, {
        role: 'operator',
      }).inject({ method: 'POST', url: commandUrl });

      expect(response.statusCode).toBe(200);
      expect(checkpointResponseSchema.parse(response.json())).toMatchObject({
        checkpoint: { id: berth.id, assigneeUserIds: [colleague] },
      });
      expect(assigneesOfOne(response)).toEqual([colleague]);
      expect(checkpoints.command).toHaveBeenCalledExactlyOnceWith(
        context,
        berth.id,
        command,
      );
    });

    it.each(['contributor', 'viewer'] as const)(
      'answers 403 to a %s without calling the service',
      async (role) => {
        const checkpoints = createFakeCheckpoints();
        const response = await createServer(checkpoints, { role }).inject({
          method: 'POST',
          url: commandUrl,
        });

        expect(response.statusCode).toBe(403);
        expect(checkpoints.command).not.toHaveBeenCalled();
      },
    );

    it('answers 409 with its own code when the command does not apply', async () => {
      const response = await createServer(
        createFakeCheckpoints({
          command: vi.fn(() =>
            Promise.resolve({
              ok: false as const,
              reason: 'invalid_status_change' as const,
              status: 'in_progress' as const,
            }),
          ),
        }),
      ).inject({ method: 'POST', url: commandUrl });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        error: { code: 'invalid_status_change' },
      });
    });

    it.each(['not_found', 'not_a_member'] as const)(
      'answers 404 when the service says %s',
      async (reason) => {
        const response = await createServer(
          createFakeCheckpoints({
            command: vi.fn(() =>
              Promise.resolve({ ok: false as const, reason }),
            ),
          }),
        ).inject({ method: 'POST', url: commandUrl });

        expect(response.statusCode).toBe(404);
      },
    );

    it('answers 404 for an id that is not an id without calling the service', async () => {
      const checkpoints = createFakeCheckpoints();
      const response = await createServer(checkpoints).inject({
        method: 'POST',
        url: `/v1/orgs/acme/checkpoints/not-an-id/${command}`,
      });

      expect(response.statusCode).toBe(404);
      expect(checkpoints.command).not.toHaveBeenCalled();
    });

    it('answers 404 to a non-member without calling the service', async () => {
      const checkpoints = createFakeCheckpoints();
      const response = await createServer(checkpoints, {
        member: false,
      }).inject({ method: 'POST', url: commandUrl });

      expect(response.statusCode).toBe(404);
      expect(checkpoints.command).not.toHaveBeenCalled();
    });
  });
});
