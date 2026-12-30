import { memberDetailsResponseSchema } from '@relaygrid/contracts';
import type { MemberDetails, MemberRefusal } from '@relaygrid/db';
import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedSession, AuthPort } from '../auth/port.js';
import type {
  MembershipRole,
  OrganizationService,
  OrganizationSummary,
} from '../organizations/port.js';
import { createApiServer } from '../server.js';

import type { MemberService } from './port.js';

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

const userId = '22222222-2222-4222-8222-222222222222';
const url = `/v1/orgs/acme/members/${userId}`;
const context = { userId: 'user-1', organizationId: acme.id };

const member = {
  userId,
  name: 'Con',
  email: 'con@example.com',
  role: 'viewer',
} as const;

const details: MemberDetails = {
  member,
  assignableRoles: ['contributor', 'viewer'],
  removable: true,
  unfinishedWork: {
    initiatives: 1,
    workstreams: 0,
    checkpoints: 2,
    readinessChecks: 0,
    decisions: 0,
    invitations: 0,
  },
};

const codeOf = (response: { json(): unknown }) =>
  (response.json() as { error: { code: string } }).error.code;

const former = [{ userId, name: 'Con' }];

function fakeMembers(overrides: Partial<MemberService> = {}) {
  return {
    listFormer: vi.fn<MemberService['listFormer']>(() =>
      Promise.resolve(former),
    ),
    find: vi.fn<MemberService['find']>(() =>
      Promise.resolve({ ok: true, details }),
    ),
    changeRole: vi.fn<MemberService['changeRole']>(() =>
      Promise.resolve({ ok: true, member }),
    ),
    remove: vi.fn<MemberService['remove']>(() => Promise.resolve('removed')),
    ...overrides,
  } satisfies MemberService;
}

describe('member routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(
    members: MemberService,
    role: MembershipRole = 'owner',
  ) {
    const organizations = {
      findForMember: vi.fn<OrganizationService['findForMember']>(() =>
        Promise.resolve({ ...acme, role }),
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
      members,
    });
    servers.add(server);

    return server;
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  it('answers a member with what the caller may do', async () => {
    const members = fakeMembers();
    const response = await createServer(members, 'viewer').inject({ url });

    expect(response.statusCode).toBe(200);
    expect(memberDetailsResponseSchema.parse(response.json())).toEqual(details);
    expect(members.find).toHaveBeenCalledWith(context, userId);
  });

  it.each(['owner', 'operator'] as const)(
    'names former members to an %s',
    async (role) => {
      const members = fakeMembers();
      const response = await createServer(members, role).inject({
        url: '/v1/orgs/acme/former-members?limit=5',
      });

      expect(response.json()).toEqual({ items: former, nextCursor: null });
      expect(members.listFormer).toHaveBeenCalledWith(context, {
        limit: 6,
        after: null,
      });
    },
  );

  it.each(['contributor', 'viewer'] as const)(
    'names none to a %s',
    async (role) => {
      const members = fakeMembers();
      const response = await createServer(members, role).inject({
        url: '/v1/orgs/acme/former-members',
      });

      expect(response.statusCode).toBe(403);
      expect(members.listFormer).not.toHaveBeenCalled();
    },
  );

  it('refuses a cursor made up by hand', async () => {
    const members = fakeMembers();
    const server = createServer(members);
    const cursor = Buffer.from(JSON.stringify(['nope'])).toString('base64url');
    const response = await server.inject({
      url: `/v1/orgs/acme/former-members?cursor=${cursor}`,
    });

    expect(response.statusCode).toBe(400);
    expect(members.listFormer).not.toHaveBeenCalled();
  });

  it('changes a role', async () => {
    const members = fakeMembers();
    const response = await createServer(members, 'operator').inject({
      method: 'PATCH',
      url,
      payload: { role: 'viewer' },
    });

    expect(response.json()).toEqual({ member });
    expect(members.changeRole).toHaveBeenCalledWith(context, userId, 'viewer');
  });

  it('removes, for any role, since anyone may leave', async () => {
    const members = fakeMembers();
    const response = await createServer(members, 'viewer').inject({
      method: 'DELETE',
      url,
    });

    expect(response.statusCode).toBe(204);
    expect(members.remove).toHaveBeenCalledWith(context, userId);
  });

  it.each(['contributor', 'viewer'] as const)(
    'lets no %s change a role',
    async (role) => {
      const members = fakeMembers();
      const response = await createServer(members, role).inject({
        method: 'PATCH',
        url,
        payload: { role: 'viewer' },
      });

      expect(response.statusCode).toBe(403);
      expect(members.changeRole).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['not_a_member', 404, 'not_found'],
    ['not_found', 404, 'not_found'],
    ['role_not_allowed', 403, 'forbidden'],
    ['last_owner', 409, 'last_owner'],
  ] as const)('answers %s with %i', async (reason, status, code) => {
    const refused = { ok: false as const, reason: reason as MemberRefusal };
    const server = createServer(
      fakeMembers({
        find: vi.fn(() => Promise.resolve(refused as never)),
        changeRole: vi.fn(() => Promise.resolve(refused)),
        remove: vi.fn(() => Promise.resolve(reason)),
      }),
    );

    for (const request of [
      { method: 'GET', url },
      { method: 'PATCH', url, payload: { role: 'viewer' } },
      { method: 'DELETE', url },
    ] as const) {
      const response = await server.inject(request);

      expect(response.statusCode, request.method).toBe(status);
      expect(codeOf(response)).toBe(code);
    }
  });

  it.each([{}, { role: 'admin' }, { role: 'viewer', removed: true }])(
    'refuses the body %j',
    async (payload) => {
      const members = fakeMembers();
      const response = await createServer(members).inject({
        method: 'PATCH',
        url,
        payload,
      });

      expect(response.statusCode).toBe(400);
      expect(members.changeRole).not.toHaveBeenCalled();
    },
  );

  it('does not ask for a member whose id is no id', async () => {
    const members = fakeMembers();
    const server = createServer(members);

    for (const method of ['GET', 'DELETE'] as const) {
      const response = await server.inject({
        method,
        url: '/v1/orgs/acme/members/nope',
      });

      expect(response.statusCode).toBe(404);
    }

    expect(members.find).not.toHaveBeenCalled();
    expect(members.remove).not.toHaveBeenCalled();
  });
});
