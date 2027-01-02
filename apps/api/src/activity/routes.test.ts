import { activityPageSchema } from '@relaygrid/contracts';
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

import type { ActivityRow, ActivityService } from './port.js';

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

const subjectId = '22222222-2222-4222-8222-222222222222';
const actorUserId = '33333333-3333-4333-8333-333333333333';

function eventRow(id: string, micros: number): ActivityRow {
  return {
    id,
    type: 'initiative.created',
    subjectType: 'initiative',
    subjectId,
    subjectName: 'Launch',
    actorUserId,
    payload: { name: 'Launch' },
    createdAt: new Date(micros / 1000),
    createdAtMicros: micros,
  };
}

const newest = eventRow(
  '44444444-4444-4444-8444-444444444444',
  1_765_000_000_123_456,
);
const older = eventRow(
  '55555555-5555-4555-8555-555555555555',
  1_765_000_000_123_400,
);

const url = '/v1/orgs/acme/activity';
const context = { userId: 'user-1', organizationId: acme.id };

function createFakeActivity(rows: readonly ActivityRow[] = []) {
  return {
    list: vi.fn<ActivityService['list']>(() => Promise.resolve(rows)),
  } satisfies ActivityService;
}

describe('activity route', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(
    activity: ActivityService,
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
      activity,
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

  it.each(['owner', 'operator'] as const)(
    'lets an %s read the first page, and keeps the exact time out of it',
    async (role) => {
      const activity = createFakeActivity([newest]);
      const response = await createServer(activity, { role }).inject({
        method: 'GET',
        url,
      });

      expect(response.statusCode).toBe(200);

      const page = activityPageSchema.parse(response.json());

      expect(page).toEqual({
        items: [
          {
            id: newest.id,
            type: 'initiative.created',
            subjectType: 'initiative',
            subjectId,
            subjectName: 'Launch',
            actorUserId,
            payload: { name: 'Launch' },
            createdAt: newest.createdAt.toISOString(),
          },
        ],
        nextCursor: null,
      });
      expect(response.body).not.toContain('createdAtMicros');
      // One more row than the default page, to learn whether there is a next.
      expect(activity.list).toHaveBeenCalledExactlyOnceWith(context, {
        limit: 26,
        after: null,
        subjectType: undefined,
        subjectId: undefined,
      });
    },
  );

  it.each(['contributor', 'viewer'] as const)(
    "answers 403 to a %s without calling the service, so no colleague's work leaks",
    async (role) => {
      const activity = createFakeActivity([newest]);
      const response = await createServer(activity, { role }).inject({
        method: 'GET',
        url,
      });

      expect(response.statusCode).toBe(403);
      expect(response.body).not.toContain(actorUserId);
      expect(activity.list).not.toHaveBeenCalled();
    },
  );

  it('answers 404 to a non-member without calling the service', async () => {
    const activity = createFakeActivity();
    const response = await createServer(activity, { member: false }).inject({
      method: 'GET',
      url,
    });

    expect(response.statusCode).toBe(404);
    expect(activity.list).not.toHaveBeenCalled();
  });

  it('passes the subject filters on', async () => {
    const activity = createFakeActivity();

    await createServer(activity).inject({
      method: 'GET',
      url: `${url}?subjectType=initiative&subjectId=${subjectId}&limit=5`,
    });

    expect(activity.list).toHaveBeenCalledExactlyOnceWith(context, {
      limit: 6,
      after: null,
      subjectType: 'initiative',
      subjectId,
    });
  });

  it('builds the next cursor from the exact time and id of the last row shown, and resumes after it', async () => {
    const activity = createFakeActivity([newest, older]);
    const server = createServer(activity);
    const first = await server.inject({ method: 'GET', url: `${url}?limit=1` });
    const { nextCursor } = activityPageSchema.parse(first.json());

    expect(nextCursor).toBe(encodeCursor([newest.createdAtMicros, newest.id]));

    await server.inject({
      method: 'GET',
      url: `${url}?limit=1&cursor=${nextCursor}`,
    });

    expect(activity.list).toHaveBeenLastCalledWith(context, {
      limit: 2,
      after: [newest.createdAtMicros, newest.id],
      subjectType: undefined,
      subjectId: undefined,
    });
  });

  it.each([
    ['a subject type with capitals', 'subjectType=Initiative', 'subjectType'],
    ['a subject type with a dash', 'subjectType=a-b', 'subjectType'],
    [
      'a subject type over 50 characters',
      `subjectType=${'a'.repeat(51)}`,
      'subjectType',
    ],
    ['a subject type with a NUL', 'subjectType=a%00b', 'subjectType'],
    ['a subject id that is not a uuid', 'subjectId=not-an-id', 'subjectId'],
  ])('answers 400 on the field for %s', async (_, query, path) => {
    const activity = createFakeActivity();
    const response = await createServer(activity).inject({
      method: 'GET',
      url: `${url}?${query}`,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: 'validation_failed', fields: [{ path }] },
    });
    expect(activity.list).not.toHaveBeenCalled();
  });

  it.each([
    ['not a cursor at all', 'not-a-cursor'],
    ['a key of the wrong shape', encodeCursor([1_765_000_000_000_000])],
    ['a time that is text', encodeCursor(['yesterday', newest.id])],
    ['a time that is not whole microseconds', encodeCursor([1.5, newest.id])],
    ['a time before 1970', encodeCursor([-1, newest.id])],
    ['a time after 2100', encodeCursor([4_200_000_000_000_000, newest.id])],
    ['an id that is not a uuid', encodeCursor([1, 'not-a-uuid'])],
    ['an id with a NUL', encodeCursor([1, 'a\u0000b'])],
  ])('answers 400 for a cursor that is %s', async (_, cursor) => {
    const activity = createFakeActivity();
    const response = await createServer(activity).inject({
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
    expect(activity.list).not.toHaveBeenCalled();
  });
});
