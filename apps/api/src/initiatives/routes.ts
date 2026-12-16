import {
  createInitiativeBodySchema,
  updateInitiativeBodySchema,
} from '@relaygrid/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import {
  notFound,
  validationFailed,
  type ApiError,
  type FieldIssue,
} from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';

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

/**
 * The `:initiativeId` of the path. A value that is not an id cannot name an
 * initiative, so it is a 404, not a database error.
 */
function readInitiativeId(request: FastifyRequest): string {
  const { initiativeId } = request.params as { initiativeId?: unknown };
  const parsed = uuid.safeParse(initiativeId);

  if (!parsed.success) {
    throw notFound('Initiative not found.');
  }

  return parsed.data;
}

/**
 * Owners and operators see who owns every initiative. A contributor or viewer
 * sees an owner only when it is themselves: who else has which work is not
 * theirs to know.
 */
function maskOwner<T extends { readonly ownerUserId: string | null }>(
  request: FastifyRequest,
  initiative: T,
): T {
  const { member } = getTenant(request);

  if (member.role === 'owner' || member.role === 'operator') {
    return initiative;
  }

  return initiative.ownerUserId === member.userId
    ? initiative
    : { ...initiative, ownerUserId: null };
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
