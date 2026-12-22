import {
  createDependencyBodySchema,
  dependencyDirections,
} from '@relaygrid/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { notFound, validationFailed } from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { readIdParam } from '../http/params.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';

import type { DependencyService } from './port.js';

export interface DependencyRoutesOptions {
  readonly dependencies: DependencyService;
}

const uuid = z.uuid();
const direction = z.enum(dependencyDirections);

/** Who is acting and for which organization, from the verified tenant only. */
function contextOf(request: FastifyRequest) {
  const { organization, member } = getTenant(request);

  return { userId: member.userId, organizationId: organization.id };
}

/**
 * The dependency routes under `/v1/orgs/:orgSlug`. Call this inside the scoped
 * plugin of `registerOrganizationRoutes`, so the session, membership, and
 * no-client-organization-id guards have already run. Owners and operators
 * write; every member reads. No response names a member, so there is nothing
 * to mask.
 */
export function registerDependencyRoutes(
  scope: FastifyInstance,
  { dependencies }: DependencyRoutesOptions,
): void {
  scope.get('/checkpoints/:checkpointId/dependencies', async (request) => {
    const checkpointId = readIdParam(
      request,
      'checkpointId',
      'Checkpoint not found.',
    );
    const { limit, after } = parsePage(request.query, [
      'string',
      'string',
      'string',
    ]);
    let key = null;

    // The key comes from the client; a value of the wrong kind must be a 400
    // here, not a database error.
    if (after) {
      const parsed = direction.safeParse(after[0]);

      if (!parsed.success || !uuid.safeParse(after[2]).success) {
        throw validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
      }

      key = [parsed.data, after[1], after[2]] as const;
    }

    const rows = await dependencies.list(contextOf(request), checkpointId, {
      limit: limit + 1,
      after: key,
    });

    if (!rows) {
      throw notFound('Checkpoint not found.');
    }

    return buildPage(rows, limit, (row) => [
      row.direction,
      row.checkpoint.title,
      row.id,
    ]);
  });

  scope.post(
    '/dependencies',
    { preHandler: requireRole('owner', 'operator') },
    async (request, reply) => {
      const body = parseRequest(createDependencyBodySchema, request.body);
      const result = await dependencies.add(contextOf(request), body);

      if (!result.ok) {
        switch (result.reason) {
          case 'not_a_member':
            throw notFound('Organization not found.');
          case 'not_found':
            throw notFound('Checkpoint not found.');
          case 'invalid':
            // The problem's name is the field code a form shows.
            throw validationFailed(
              result.problems.map((code) => ({ path: 'toCheckpointId', code })),
            );
        }
      }

      return reply.code(201).send({ dependency: result.dependency });
    },
  );

  scope.delete(
    '/dependencies/:dependencyId',
    { preHandler: requireRole('owner', 'operator') },
    async (request, reply) => {
      const id = readIdParam(request, 'dependencyId', 'Dependency not found.');
      const result = await dependencies.remove(contextOf(request), id);

      if (!result.ok) {
        throw notFound(
          result.reason === 'not_a_member'
            ? 'Organization not found.'
            : 'Dependency not found.',
        );
      }

      return reply.code(204).send();
    },
  );
}
