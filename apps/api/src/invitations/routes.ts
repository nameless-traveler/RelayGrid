import {
  createInvitationBodySchema,
  invitationTokenBodySchema,
} from '@relaygrid/contracts';
import { invitableRoles, type InviteRefusal } from '@relaygrid/db';
import { MailError } from '@relaygrid/observability';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { getAuthSession, type createSessionGuard } from '../auth/plugin.js';
import { ApiError, conflict, forbidden, notFound } from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { readIdParam } from '../http/params.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';
import type { ApiFastifyInstance } from '../types.js';

import type { InvitationService, SendInvitation } from './port.js';
import { hashInvitationToken, newInvitationToken } from './token.js';

export interface InvitationRoutesOptions {
  readonly invitations: InvitationService;
  readonly send: SendInvitation;
}

/** Who is acting and for which organization, from the verified tenant only. */
function contextOf(request: FastifyRequest) {
  const { organization, member } = getTenant(request);

  return { userId: member.userId, organizationId: organization.id };
}

const notAllowed = () =>
  forbidden('Your role does not allow inviting or withdrawing that role.');

/** The error a refused invitation turns into. */
function refusal(reason: InviteRefusal): ApiError {
  switch (reason) {
    case 'not_a_member':
      return notFound('Organization not found.');
    case 'role_not_allowed':
      return notAllowed();
    case 'already_member':
      return conflict(
        'already_member',
        'That address already belongs to a member.',
      );
    case 'waiting_not_yours':
      return conflict(
        'invitation_waiting',
        'An invitation you cannot withdraw is waiting for that address.',
      );
    case 'too_many_waiting':
      return conflict(
        'too_many_invitations',
        'This organization has as many waiting invitations as it may.',
      );
    case 'sender_limit':
      return new ApiError(
        429,
        'invitation_sender_limit',
        'You cannot send more invitation emails today.',
      );
    case 'address_limit':
      return new ApiError(
        429,
        'invitation_address_limit',
        'No more invitation emails can be sent to that address today.',
      );
  }
}

/**
 * The invitation routes under `/v1/orgs/:orgSlug`, for owners and operators.
 * Call this inside the scoped plugin of `registerOrganizationRoutes`, so the
 * session, membership, and no-client-organization-id guards have run.
 */
export function registerInvitationRoutes(
  scope: FastifyInstance,
  { invitations, send }: InvitationRoutesOptions,
): void {
  const managers = { preHandler: requireRole('owner', 'operator') };

  scope.get('/invitations', managers, async (request) => {
    const { limit, after } = parsePage(request.query, ['string']);
    const rows = await invitations.list(contextOf(request), {
      limit: limit + 1,
      after,
    });
    const page = buildPage(rows, limit, (row) => [row.email]);
    const roles = invitableRoles(getTenant(request).member.role);

    return {
      items: page.items.map((row) => ({
        ...row,
        canWithdraw: roles.includes(row.role),
      })),
      nextCursor: page.nextCursor,
      invitableRoles: roles,
    };
  });

  scope.post('/invitations', managers, async (request, reply) => {
    const body = parseRequest(createInvitationBodySchema, request.body);
    const token = newInvitationToken();
    let result;

    try {
      result = await invitations.invite(
        contextOf(request),
        {
          email: body.email,
          role: body.role,
          tokenHash: hashInvitationToken(token),
        },
        () =>
          send({
            email: body.email.toLowerCase(),
            token,
            organizationName: getTenant(request).organization.name,
            role: body.role,
          }),
      );
    } catch (error) {
      if (!(error instanceof MailError)) throw error;

      request.log.warn({ err: error }, 'Could not send an invitation');

      throw new ApiError(
        503,
        'email_not_sent',
        'The invitation email could not be sent.',
      );
    }

    if (!result.ok) {
      throw refusal(result.reason);
    }

    return reply.code(201).send({ invitation: result.invitation });
  });

  scope.delete(
    '/invitations/:invitationId',
    managers,
    async (request, reply) => {
      const id = readIdParam(request, 'invitationId', 'Invitation not found.');
      const result = await invitations.withdraw(contextOf(request), id);

      switch (result) {
        case 'withdrawn':
          return reply.code(204).send();
        case 'role_not_allowed':
          throw notAllowed();
        case 'not_a_member':
          throw notFound('Organization not found.');
        case 'not_found':
          throw notFound('Invitation not found.');
      }
    },
  );
}

/** The errors of a token that cannot be used by this caller. */
function unusable(reason: 'invalid' | 'other_address'): ApiError {
  return reason === 'invalid'
    ? new ApiError(
        404,
        'invitation_invalid',
        'This invitation is no longer valid.',
      )
    : new ApiError(
        403,
        'invitation_for_other_address',
        'This invitation was sent to another address.',
      );
}

/**
 * What a signed-in person does with the token in their email. Not under an
 * organization: they are not a member yet. The token is in the body.
 */
export function registerInvitationAccessRoutes(
  server: ApiFastifyInstance,
  {
    invitations,
    requireSession,
  }: {
    readonly invitations: InvitationService;
    readonly requireSession: ReturnType<typeof createSessionGuard>;
  },
): void {
  const holder = (request: FastifyRequest) => {
    const { token } = parseRequest(invitationTokenBodySchema, request.body);
    const { id, email } = getAuthSession(request).user;

    return [{ userId: id, email }, hashInvitationToken(token)] as const;
  };

  server.post(
    '/v1/invitations/lookup',
    { preHandler: requireSession },
    async (request) => {
      const result = await invitations.lookup(...holder(request));

      if (!result.ok) throw unusable(result.reason);

      return { invitation: result.offer };
    },
  );

  server.post(
    '/v1/invitations/accept',
    { preHandler: requireSession },
    async (request) => {
      const result = await invitations.accept(...holder(request));

      if (!result.ok) throw unusable(result.reason);

      return { organization: { slug: result.slug } };
    },
  );
}
