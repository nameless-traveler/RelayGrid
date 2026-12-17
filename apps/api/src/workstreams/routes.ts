import { createWorkstreamBodySchema } from '@relaygrid/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import {
  notFound,
  validationFailed,
  type ApiError,
  type FieldIssue,
} from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { readIdParam } from '../http/params.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';
import { maskOwner } from '../organizations/privacy.js';

import type {
  CreateWorkstreamResult,
  WorkstreamProblem,
  WorkstreamService,
} from './port.js';

export interface WorkstreamRoutesOptions {
  readonly workstreams: WorkstreamService;
}

/** Which field of the request a problem with the values belongs to. */
const problemFields = {
  owner_not_active_member: { path: 'ownerUserId', code: 'not_active_member' },
} as const satisfies Record<WorkstreamProblem, FieldIssue>;

const uuid = z.uuid();

/** Who is acting and for which organization, from the verified tenant only. */
function contextOf(request: FastifyRequest) {
  const { organization, member } = getTenant(request);

  return { userId: member.userId, organizationId: organization.id };
}

/** The `:initiativeId` of the path; one that is not an id is a 404. */
function readInitiativeId(request: FastifyRequest): string {
  return readIdParam(request, 'initiativeId', 'Initiative not found.');
}

/** The error a refused create turns into. */
function refusal(
  result: Extract<CreateWorkstreamResult, { ok: false }>,
): ApiError {
  switch (result.reason) {
    case 'not_a_member':
      return notFound('Organization not found.');
    case 'not_found':
      return notFound('Initiative not found.');
    case 'invalid':
      return validationFailed(
        result.problems.map((problem) => problemFields[problem]),
      );
  }
}

/**
 * The workstream routes under `/v1/orgs/:orgSlug`. Call this inside the scoped
 * plugin of `registerOrganizationRoutes`, so the session, membership, and
 * no-client-organization-id guards have already run. Owners and operators
 * write; every member reads, but contributors and viewers do not see whose
 * workstream it is unless it is their own.
 */
export function registerWorkstreamRoutes(
  scope: FastifyInstance,
  { workstreams }: WorkstreamRoutesOptions,
): void {
  scope.post(
    '/initiatives/:initiativeId/workstreams',
    { preHandler: requireRole('owner', 'operator') },
    async (request, reply) => {
      // The path first: an id that is not an id is a 404 before the body is read.
      const initiativeId = readInitiativeId(request);
      const body = parseRequest(createWorkstreamBodySchema, request.body);
      const result = await workstreams.create(
        contextOf(request),
        initiativeId,
        body,
      );

      if (!result.ok) {
        throw refusal(result);
      }

      // The caller is an owner or operator, who sees every owner.
      return reply.code(201).send({ workstream: result.workstream });
    },
  );

  scope.get('/initiatives/:initiativeId/workstreams', async (request) => {
    const initiativeId = readInitiativeId(request);
    const { limit, after } = parsePage(request.query, ['string', 'string']);

    // The key comes from the client; the id half is compared as a uuid, and a
    // value that is not one must be a 400 here, not a database error.
    if (after && !uuid.safeParse(after[1]).success) {
      throw validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
    }

    const rows = await workstreams.list(contextOf(request), initiativeId, {
      limit: limit + 1,
      after,
    });

    if (!rows) {
      throw notFound('Initiative not found.');
    }

    const page = buildPage(rows, limit, (row) => [row.name, row.id]);

    return {
      items: page.items.map((row) => maskOwner(request, row)),
      nextCursor: page.nextCursor,
    };
  });
}
