import { createInitiativeBodySchema } from '@relaygrid/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { notFound, validationFailed, type FieldIssue } from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';

import type { InitiativeProblem, InitiativeService } from './port.js';

export interface InitiativeRoutesOptions {
  readonly initiatives: InitiativeService;
}

/** Which field of the request a problem with the values belongs to. */
const problemFields = {
  owner_not_active_member: { path: 'ownerUserId', code: 'not_active_member' },
  dates_out_of_order: { path: 'dueDate', code: 'before_start_date' },
} as const satisfies Record<InitiativeProblem, FieldIssue>;

const uuid = z.uuid();

/**
 * The initiative routes under `/v1/orgs/:orgSlug`. Call this inside the scoped
 * plugin of `registerOrganizationRoutes`, so the session, membership, and
 * no-client-organization-id guards have already run. Owners and operators
 * write; every member reads.
 */
export function registerInitiativeRoutes(
  scope: FastifyInstance,
  { initiatives }: InitiativeRoutesOptions,
): void {
  scope.post(
    '/initiatives',
    { preHandler: requireRole('owner', 'operator') },
    async (request, reply) => {
      const { organization, member } = getTenant(request);
      const body = parseRequest(createInitiativeBodySchema, request.body);
      const result = await initiatives.create(
        { userId: member.userId, organizationId: organization.id },
        body,
      );

      if (!result.ok) {
        if (result.reason === 'not_a_member') {
          throw notFound('Organization not found.');
        }

        throw validationFailed(
          result.problems.map((problem) => problemFields[problem]),
        );
      }

      return reply.code(201).send({ initiative: result.initiative });
    },
  );

  scope.get('/initiatives', async (request) => {
    const { organization, member } = getTenant(request);
    const { limit, after } = parsePage(request.query, ['string', 'string']);

    // The key comes from the client; the id half is compared as a uuid, and a
    // value that is not one must be a 400 here, not a database error.
    if (after && !uuid.safeParse(after[1]).success) {
      throw validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
    }

    const rows = await initiatives.list(
      { userId: member.userId, organizationId: organization.id },
      { limit: limit + 1, after },
    );

    return buildPage(rows, limit, (row) => [row.name, row.id]);
  });
}
