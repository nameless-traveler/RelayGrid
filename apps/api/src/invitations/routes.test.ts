import {
  invitationOfferResponseSchema,
  invitationResponseSchema,
} from '@relaygrid/contracts';
import type { InviteRefusal, WithdrawResult } from '@relaygrid/db';
import { createLogger, MailError } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedSession, AuthPort } from '../auth/port.js';
import type {
  MembershipRole,
  OrganizationService,
  OrganizationSummary,
} from '../organizations/port.js';
import { createApiServer } from '../server.js';

import type { InvitationService, SendInvitation } from './port.js';
import { hashInvitationToken } from './token.js';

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

const invitation = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'new@example.com',
  role: 'viewer',
  createdAt: new Date('2026-12-30T10:00:00.000Z'),
  expiresAt: new Date('2027-01-06T10:00:00.000Z'),
} as const;

const url = '/v1/orgs/acme/invitations';
const token = 't'.repeat(43);
const context = { userId: 'user-1', organizationId: acme.id };
const holder = [
  { userId: 'user-1', email: 'ada@example.com' },
  hashInvitationToken(token),
];

const codeOf = (response: { json(): unknown }) =>
  (response.json() as { error: { code: string } }).error.code;

function fakeInvitations(overrides: Partial<InvitationService> = {}) {
  return {
    invite: vi.fn<InvitationService['invite']>(
      async (_context, _input, send) => {
        await send();

        return { ok: true, invitation };
      },
    ),
    list: vi.fn<InvitationService['list']>(() => Promise.resolve([invitation])),
    withdraw: vi.fn<InvitationService['withdraw']>(() =>
      Promise.resolve('withdrawn'),
    ),
    lookup: vi.fn<InvitationService['lookup']>(() =>
      Promise.resolve({
        ok: true,
        offer: {
          organization: { name: acme.name, slug: acme.slug },
          role: 'viewer',
        },
      }),
    ),
    accept: vi.fn<InvitationService['accept']>(() =>
      Promise.resolve({ ok: true, slug: 'acme' }),
    ),
    ...overrides,
  } satisfies InvitationService;
}

describe('invitation routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(
    invitations: InvitationService,
    {
      role = 'owner',
      send = () => Promise.resolve(),
    }: { role?: MembershipRole; send?: SendInvitation } = {},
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
      invitations: { invitations, send },
    });
    servers.add(server);

    return server;
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  const body = { email: 'New@Example.com', role: 'viewer' };

  it('invites with a new token, mails it, and stores only its hash', async () => {
    const invitations = fakeInvitations();
    const send = vi.fn<SendInvitation>(() => Promise.resolve());
    const response = await createServer(invitations, { send }).inject({
      method: 'POST',
      url,
      payload: body,
    });

    expect(response.statusCode).toBe(201);
    expect(invitationResponseSchema.parse(response.json()).invitation.id).toBe(
      invitation.id,
    );

    const [message] = send.mock.calls[0]!;

    expect(message).toMatchObject({
      email: 'new@example.com',
      organizationName: 'Acme Logistics',
      role: 'viewer',
    });
    expect(invitations.invite).toHaveBeenCalledWith(
      context,
      {
        email: 'New@Example.com',
        role: 'viewer',
        tokenHash: hashInvitationToken(message.token),
      },
      expect.any(Function),
    );
    expect(response.body).not.toContain(message.token);
  });

  it.each([
    ['not_a_member', 404, 'not_found'],
    ['role_not_allowed', 403, 'forbidden'],
    ['already_member', 409, 'already_member'],
    ['waiting_not_yours', 409, 'invitation_waiting'],
    ['too_many_waiting', 409, 'too_many_invitations'],
    ['sender_limit', 429, 'invitation_sender_limit'],
    ['address_limit', 429, 'invitation_address_limit'],
  ] as const)(
    'answers %s with %i',
    async (reason: InviteRefusal, status, code) => {
      const invitations = fakeInvitations({
        invite: vi.fn(() => Promise.resolve({ ok: false as const, reason })),
      });
      const response = await createServer(invitations).inject({
        method: 'POST',
        url,
        payload: body,
      });

      expect(response.statusCode).toBe(status);
      expect(codeOf(response)).toBe(code);
    },
  );

  it('answers 503 when the mail server refuses, and 500 for anything else', async () => {
    const mail = createServer(fakeInvitations(), {
      send: () => Promise.reject(new MailError(new Error('refused'))),
    });
    const refused = await mail.inject({ method: 'POST', url, payload: body });

    expect(refused.statusCode).toBe(503);
    expect(codeOf(refused)).toBe('email_not_sent');

    const broken = createServer(
      fakeInvitations({
        invite: vi.fn(() => Promise.reject(new Error('database down'))),
      }),
    );

    expect(
      (await broken.inject({ method: 'POST', url, payload: body })).statusCode,
    ).toBe(500);
  });

  it.each([
    { email: 'not-an-address', role: 'viewer' },
    { email: 'a@example.com', role: 'admin' },
    { email: 'a@example.com', role: 'viewer', id: 'mine' },
    {},
  ])('refuses the body %j before anything happens', async (payload) => {
    const invitations = fakeInvitations();
    const response = await createServer(invitations).inject({
      method: 'POST',
      url,
      payload,
    });

    expect(response.statusCode).toBe(400);
    expect(invitations.invite).not.toHaveBeenCalled();
  });

  it('lists a page with what the caller may invite and withdraw', async () => {
    const invitations = fakeInvitations({
      list: vi.fn(() =>
        Promise.resolve([{ ...invitation, role: 'owner' as const }]),
      ),
    });
    const response = await createServer(invitations, {
      role: 'operator',
    }).inject({ url: `${url}?limit=10` });

    expect(response.json()).toMatchObject({
      items: [{ email: 'new@example.com', canWithdraw: false }],
      nextCursor: null,
      invitableRoles: ['contributor', 'viewer'],
    });
    expect(invitations.list).toHaveBeenCalledWith(context, {
      limit: 11,
      after: null,
    });
  });

  it.each([
    ['withdrawn', 204],
    ['role_not_allowed', 403],
    ['not_a_member', 404],
    ['not_found', 404],
  ] as const)('withdraws: %s is %i', async (result: WithdrawResult, status) => {
    const invitations = fakeInvitations({
      withdraw: vi.fn(() => Promise.resolve(result)),
    });
    const response = await createServer(invitations).inject({
      method: 'DELETE',
      url: `${url}/${invitation.id}`,
    });

    expect(response.statusCode).toBe(status);
  });

  it('does not ask for an invitation whose id is no id', async () => {
    const invitations = fakeInvitations();
    const response = await createServer(invitations).inject({
      method: 'DELETE',
      url: `${url}/nope`,
    });

    expect(response.statusCode).toBe(404);
    expect(invitations.withdraw).not.toHaveBeenCalled();
  });

  it('lets only owners and operators reach them', async () => {
    const invitations = fakeInvitations();
    const server = createServer(invitations, { role: 'contributor' });

    expect((await server.inject({ url })).statusCode).toBe(403);
    expect(
      (await server.inject({ method: 'POST', url, payload: body })).statusCode,
    ).toBe(403);
  });

  it('looks up and accepts by the hash of the token in the body', async () => {
    const invitations = fakeInvitations();
    const server = createServer(invitations);
    const post = (action: string) =>
      server.inject({
        method: 'POST',
        url: `/v1/invitations/${action}`,
        payload: { token },
      });

    const offer = await post('lookup');

    expect(invitationOfferResponseSchema.parse(offer.json())).toBeTruthy();
    expect(invitations.lookup).toHaveBeenCalledWith(...holder);
    expect((await post('accept')).json()).toEqual({
      organization: { slug: 'acme' },
    });
    expect(invitations.accept).toHaveBeenCalledWith(...holder);
  });

  it.each([
    ['invalid', 404, 'invitation_invalid'],
    ['other_address', 403, 'invitation_for_other_address'],
  ] as const)(
    'answers a token that is %s with %i',
    async (reason, status, code) => {
      const refused = () => Promise.resolve({ ok: false as const, reason });
      const server = createServer(
        fakeInvitations({ lookup: vi.fn(refused), accept: vi.fn(refused) }),
      );

      for (const action of ['lookup', 'accept']) {
        const response = await server.inject({
          method: 'POST',
          url: `/v1/invitations/${action}`,
          payload: { token },
        });

        expect(response.statusCode, action).toBe(status);
        expect(codeOf(response)).toBe(code);
      }
    },
  );
});
