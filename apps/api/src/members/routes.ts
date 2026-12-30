import { updateMemberBodySchema } from '@relaygrid/contracts';
import type { MemberRefusal } from '@relaygrid/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import {
  conflict,
  forbidden,
  notFound,
  type ApiError,
} from '../http/errors.js';
import { readIdParam } from '../http/params.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';

import type { MemberService } from './port.js';

/** Who is acting and for which organization, from the verified tenant only. */
function contextOf(request: FastifyRequest) {
  const { organization, member } = getTenant(request);

  return { userId: member.userId, organizationId: organization.id };
}

function readUserId(request: FastifyRequest): string {
  return readIdParam(request, 'userId', 'Member not found.');
}

/** The error a refused read or change turns into. */
function refusal(reason: MemberRefusal): ApiError {
  switch (reason) {
    case 'not_a_member':
      return notFound('Organization not found.');
    case 'not_found':
      return notFound('Member not found.');
    case 'role_not_allowed':
      return forbidden();
    case 'last_owner':
      return conflict(
        'last_owner',
        'An organization needs at least one owner.',
      );
  }
}

/**
 * The routes of one member under `/v1/orgs/:orgSlug`. Call this inside the
 * scoped plugin of `registerOrganizationRoutes`, so the session, membership,
 * and no-client-organization-id guards have run.
 */
export function registerMemberRoutes(
  scope: FastifyInstance,
  { members }: { readonly members: MemberService },
): void {
  const url = '/members/:userId';

  // Anyone may read or remove themselves, so the repository decides who.
  scope.get(url, async (request) => {
    const result = await members.find(contextOf(request), readUserId(request));

    if (!result.ok) throw refusal(result.reason);

    return result.details;
  });

  scope.patch(
    url,
    { preHandler: requireRole('owner', 'operator') },
    async (request) => {
      const userId = readUserId(request);
      const { role } = parseRequest(updateMemberBodySchema, request.body);
      const result = await members.changeRole(contextOf(request), userId, role);

      if (!result.ok) throw refusal(result.reason);

      return { member: result.member };
    },
  );

  scope.delete(url, async (request, reply) => {
    const result = await members.remove(
      contextOf(request),
      readUserId(request),
    );

    if (result !== 'removed') throw refusal(result);

    return reply.code(204).send();
  });
}
