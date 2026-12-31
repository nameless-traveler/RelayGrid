import {
  createInitiativeBodySchema,
  updateInitiativeBodySchema,
} from '@relaygrid/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import {
  type ApiError,
  changedElsewhere,
  type FieldIssue,
  notFound,
  validationFailed,
} from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { readIdParam } from '../http/params.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';
import { maskOwner } from '../organizations/privacy.js';

import type {
  CreateInitiativeResult,
  InitiativeProblem,
  InitiativeService,
  UpdateInitiativeResult,
} from './port.js';

export interface InitiativeRoutesOptions {
  readonly initiatives: InitiativeService;
}

/** Which field of the request a problem with the values belongs to. */
const problemFields = {
  owner_not_active_member: { path: 'ownerUserId', code: 'not_active_member' },
  dates_out_of_order: { path: 'dueDate', code: 'before_start_date' },
} as const satisfies Record<InitiativeProblem, FieldIssue>;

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

/** The error a refused create or update turns into. */
function refusal(
  result: Extract<
    CreateInitiativeResult | UpdateInitiativeResult,
    { ok: false }
  >,
): ApiError {
  switch (result.reason) {
    case 'not_a_member':
      return notFound('Organization not found.');
    case 'not_found':
      return notFound('Initiative not found.');
    case 'changed_elsewhere':
      return changedElsewhere(result.fields);
    case 'invalid':
      return validationFailed(
        result.problems.map((problem) => problemFields[problem]),
      );
  }
}

/**
 * The initiative routes under `/v1/orgs/:orgSlug`. Call this inside the scoped
 * plugin of `registerOrganizationRoutes`, so the session, membership, and
 * no-client-organization-id guards have already run. Owners and operators
 * write; every member reads, but contributors and viewers do not see whose
 * initiative it is unless it is their own.
 */
export function registerInitiativeRoutes(
  scope: FastifyInstance,
  { initiatives }: InitiativeRoutesOptions,
): void {
  scope.post(
    '/initiatives',
    { preHandler: requireRole('owner', 'operator') },
    async (request, reply) => {
      const body = parseRequest(createInitiativeBodySchema, request.body);
      const result = await initiatives.create(contextOf(request), body);

      if (!result.ok) {
        throw refusal(result);
      }

      return reply.code(201).send({ initiative: result.initiative });
    },
  );

  scope.get('/initiatives', async (request) => {
    const { limit, after } = parsePage(request.query, ['string', 'string']);

    // The key comes from the client; the id half is compared as a uuid, and a
    // value that is not one must be a 400 here, not a database error.
    if (after && !uuid.safeParse(after[1]).success) {
      throw validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
    }

    const rows = await initiatives.list(contextOf(request), {
      limit: limit + 1,
      after,
    });

    const page = buildPage(rows, limit, (row) => [row.name, row.id]);

    return {
      items: page.items.map((row) => maskOwner(request, row)),
      nextCursor: page.nextCursor,
    };
  });

  scope.get('/initiatives/:initiativeId', async (request) => {
    const initiative = await initiatives.find(
      contextOf(request),
      readInitiativeId(request),
    );

    if (!initiative) {
      throw notFound('Initiative not found.');
    }

    return { initiative: maskOwner(request, initiative) };
  });

  scope.patch(
    '/initiatives/:initiativeId',
    { preHandler: requireRole('owner', 'operator') },
    async (request) => {
      const id = readInitiativeId(request);
      const changes = parseRequest(updateInitiativeBodySchema, request.body);
      const result = await initiatives.update(contextOf(request), id, changes);

      if (!result.ok) {
        throw refusal(result);
      }

      return { initiative: result.initiative };
    },
  );
}
