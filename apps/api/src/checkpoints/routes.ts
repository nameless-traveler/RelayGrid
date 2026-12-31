import {
  checkpointCommands,
  createCheckpointBodySchema,
  maxCheckpointAssignees,
  updateCheckpointBodySchema,
  type CheckpointCommand,
} from '@relaygrid/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import {
  type ApiError,
  changedElsewhere,
  conflict,
  type FieldIssue,
  notFound,
  validationFailed,
} from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { readIdParam } from '../http/params.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';
import { maskAssignees } from '../organizations/privacy.js';

import {
  noDueDateKey,
  type CheckpointCommandResult,
  type CheckpointProblem,
  type CheckpointService,
  type CreateCheckpointResult,
  type UpdateCheckpointResult,
} from './port.js';

export interface CheckpointRoutesOptions {
  readonly checkpoints: CheckpointService;
}

/** Which field of the request a problem with the values belongs to. */
const problemFields = {
  assignee_not_active_member: {
    path: 'assigneeUserIds',
    code: 'not_active_member',
  },
  too_many_assignees: { path: 'assigneeUserIds', code: 'too_big' },
} as const satisfies Record<CheckpointProblem, FieldIssue>;

const uuid = z.uuid();
const calendarDate = z.iso.date();

/** Who is acting and for which organization, from the verified tenant only. */
function contextOf(request: FastifyRequest) {
  const { organization, member } = getTenant(request);

  return { userId: member.userId, organizationId: organization.id };
}

function readInitiativeId(request: FastifyRequest): string {
  return readIdParam(request, 'initiativeId', 'Initiative not found.');
}

function readWorkstreamId(request: FastifyRequest): string {
  return readIdParam(request, 'workstreamId', 'Workstream not found.');
}

function readCheckpointId(request: FastifyRequest): string {
  return readIdParam(request, 'checkpointId', 'Checkpoint not found.');
}

/**
 * The error a refused create, update, or command turns into. `missing` says
 * what a `not_found` means: the workstream when creating, the checkpoint
 * otherwise.
 */
function refusal(
  result: Extract<
    CreateCheckpointResult | UpdateCheckpointResult | CheckpointCommandResult,
    { ok: false }
  >,
  missing: string,
): ApiError {
  switch (result.reason) {
    case 'not_a_member':
      return notFound('Organization not found.');
    case 'not_found':
      return notFound(missing);
    case 'changed_elsewhere':
      return changedElsewhere(result.fields);
    case 'invalid':
      return validationFailed(
        result.problems.map((problem) => problemFields[problem]),
      );
    case 'invalid_status_change':
      return conflict(
        'invalid_status_change',
        `The checkpoint is ${result.status.replace('_', ' ')}, so that change does not apply.`,
      );
  }
}

/**
 * The checkpoint routes under `/v1/orgs/:orgSlug`. Call this inside the scoped
 * plugin of `registerOrganizationRoutes`, so the session, membership, and
 * no-client-organization-id guards have already run. Owners and operators
 * write; every member reads, but contributors and viewers see an assignee only
 * when it is themselves.
 */
export function registerCheckpointRoutes(
  scope: FastifyInstance,
  { checkpoints }: CheckpointRoutesOptions,
): void {
  scope.post(
    '/initiatives/:initiativeId/workstreams/:workstreamId/checkpoints',
    { preHandler: requireRole('owner', 'operator') },
    async (request, reply) => {
      // The path first: an id that is not an id is a 404 before the body is read.
      const initiativeId = readInitiativeId(request);
      const workstreamId = readWorkstreamId(request);
      const body = parseRequest(createCheckpointBodySchema, request.body);
      const result = await checkpoints.create(
        contextOf(request),
        initiativeId,
        workstreamId,
        body,
      );

      if (!result.ok) {
        throw refusal(result, 'Workstream not found.');
      }

      // The caller is an owner or operator, who sees every assignee.
      return reply.code(201).send({ checkpoint: result.checkpoint });
    },
  );

  scope.get(
    '/initiatives/:initiativeId/workstreams/:workstreamId/checkpoints',
    async (request) => {
      const initiativeId = readInitiativeId(request);
      const workstreamId = readWorkstreamId(request);
      const { limit, after } = parsePage(request.query, [
        'string',
        'string',
        'string',
      ]);

      // The key comes from the client; its parts are compared as a date and a
      // uuid, and a value that is not one must be a 400 here, not a database
      // error.
      if (
        after &&
        (!calendarDate.safeParse(after[0]).success ||
          !uuid.safeParse(after[2]).success)
      ) {
        throw validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
      }

      const rows = await checkpoints.list(
        contextOf(request),
        initiativeId,
        workstreamId,
        { limit: limit + 1, after },
      );

      if (!rows) {
        throw notFound('Workstream not found.');
      }

      const page = buildPage(rows, limit, (row) => [
        row.dueDate ?? noDueDateKey,
        row.title,
        row.id,
      ]);

      return {
        items: page.items.map((row) => maskAssignees(request, row)),
        nextCursor: page.nextCursor,
      };
    },
  );

  scope.get('/checkpoints/:checkpointId', async (request) => {
    const checkpoint = await checkpoints.find(
      contextOf(request),
      readCheckpointId(request),
    );

    if (!checkpoint) {
      throw notFound('Checkpoint not found.');
    }

    return { checkpoint: maskAssignees(request, checkpoint) };
  });

  scope.patch(
    '/checkpoints/:checkpointId',
    { preHandler: requireRole('owner', 'operator') },
    async (request) => {
      // The id first: one that is not an id is a 404 before the body is read.
      const id = readCheckpointId(request);
      const changes = parseRequest(updateCheckpointBodySchema, request.body);
      const result = await checkpoints.update(contextOf(request), id, {
        ...changes,
        maxAssignees: maxCheckpointAssignees,
      });

      if (!result.ok) {
        throw refusal(result, 'Checkpoint not found.');
      }

      // The caller is an owner or operator, who sees every assignee.
      return { checkpoint: result.checkpoint };
    },
  );

  for (const command of checkpointCommands) {
    registerCommand(scope, checkpoints, command);
  }
}

/** `POST /checkpoints/:checkpointId/<command>`: no body, the new state back. */
function registerCommand(
  scope: FastifyInstance,
  checkpoints: CheckpointService,
  command: CheckpointCommand,
): void {
  scope.post(
    `/checkpoints/:checkpointId/${command}`,
    { preHandler: requireRole('owner', 'operator') },
    async (request) => {
      const result = await checkpoints.command(
        contextOf(request),
        readCheckpointId(request),
        command,
      );

      if (!result.ok) {
        throw refusal(result, 'Checkpoint not found.');
      }

      // The caller is an owner or operator, who sees every assignee.
      return { checkpoint: result.checkpoint };
    },
  );
}
