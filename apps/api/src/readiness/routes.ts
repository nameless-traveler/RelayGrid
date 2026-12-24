import {
  createDecisionBodySchema,
  createReadinessCheckBodySchema,
  decisionCommands,
  readinessCheckCommands,
  readinessResultBodySchema,
  updateDecisionBodySchema,
  updateReadinessCheckBodySchema,
} from '@relaygrid/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import {
  conflict,
  notFound,
  validationFailed,
  type ApiError,
} from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { readIdParam } from '../http/params.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';
import { maskOwner } from '../organizations/privacy.js';

import {
  noDueDateKey,
  type DecisionService,
  type OwnedRecord,
  type ReadinessCheckService,
  type RecordCommandResult,
  type RecordRepository,
  type SaveRecordResult,
} from './port.js';

export interface ReadinessCheckRoutesOptions {
  readonly readinessChecks: ReadinessCheckService;
}

export interface DecisionRoutesOptions {
  readonly decisions: DecisionService;
}

/** What differs between the routes of the two kinds of record. */
interface RecordKind<R extends OwnedRecord, Command extends string, Key> {
  /** The path segment of the collection. */
  readonly collection: string;
  /** The key of one record in a response. */
  readonly responseKey: string;
  /** For messages: `Readiness check`. */
  readonly noun: string;
  readonly parent: { readonly path: string; readonly noun: string };
  readonly parentParam: string;
  readonly idParam: string;
  readonly createBody: z.ZodType<
    Parameters<RecordRepository<R, Command, Key>['create']>[2]
  >;
  readonly updateBody: z.ZodType<
    Parameters<RecordRepository<R, Command, Key>['update']>[2]
  >;
  readonly commands: readonly Command[];
  /** The commands that take an optional body of evidence. */
  readonly evidenceCommands?: readonly Command[];
  /** How many strings the cursor holds. */
  readonly cursorLength: number;
  /** The sort key of a record, as the cursor holds it. */
  keyOf(record: R): readonly string[];
  /** The key back from a cursor's strings, or null when they are not one. */
  readKey(parts: readonly string[]): Key | null;
}

const uuid = z.uuid();
const calendarDate = z.iso.date();

/** Who is acting and for which organization, from the verified tenant only. */
function contextOf(request: FastifyRequest) {
  const { organization, member } = getTenant(request);

  return { userId: member.userId, organizationId: organization.id };
}

/** The error a refused write turns into; `missing` says what was not found. */
function refusal(
  result: Extract<
    SaveRecordResult<unknown> | RecordCommandResult<unknown>,
    { ok: false }
  >,
  noun: string,
  missing: string,
): ApiError {
  switch (result.reason) {
    case 'not_a_member':
      return notFound('Organization not found.');
    case 'not_found':
      return notFound(`${missing} not found.`);
    case 'invalid':
      return validationFailed([
        { path: 'ownerUserId', code: 'not_active_member' },
      ]);
    case 'invalid_status_change':
      return conflict(
        'invalid_status_change',
        `The ${noun.toLowerCase()} is ${result.status}, so that change does not apply.`,
      );
  }
}

/**
 * List and create under the parent; read, change, delete, and command by the
 * record's own id. Owners and operators write; every member reads, but
 * contributors and viewers see an owner only when it is themselves.
 */
function registerRecordRoutes<
  R extends OwnedRecord,
  Command extends string,
  Key,
>(
  scope: FastifyInstance,
  service: RecordRepository<R, Command, Key>,
  kind: RecordKind<R, Command, Key>,
): void {
  const { noun, responseKey } = kind;
  const collectionUrl = `/${kind.parent.path}/:${kind.parentParam}/${kind.collection}`;
  const oneUrl = `/${kind.collection}/:${kind.idParam}`;
  const write = { preHandler: requireRole('owner', 'operator') };
  const readParentId = (request: FastifyRequest) =>
    readIdParam(request, kind.parentParam, `${kind.parent.noun} not found.`);
  const readId = (request: FastifyRequest) =>
    readIdParam(request, kind.idParam, `${noun} not found.`);

  scope.get(collectionUrl, async (request) => {
    const parentId = readParentId(request);
    const { limit, after } = parsePage(
      request.query,
      Array.from({ length: kind.cursorLength }, () => 'string' as const),
    );
    let key: Key | null = null;

    // The key comes from the client; a value that is not one must be a 400
    // here, not a database error.
    if (after) {
      key = kind.readKey(after.map(String));

      if (key === null) {
        throw validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
      }
    }

    const rows = await service.list(contextOf(request), parentId, {
      limit: limit + 1,
      after: key,
    });

    if (!rows) {
      throw notFound(`${kind.parent.noun} not found.`);
    }

    const page = buildPage(rows, limit, (row) => [...kind.keyOf(row)]);

    return {
      items: page.items.map((row) => maskOwner(request, row)),
      nextCursor: page.nextCursor,
    };
  });

  scope.post(collectionUrl, write, async (request, reply) => {
    // The path first: an id that is not an id is a 404 before the body is read.
    const parentId = readParentId(request);
    const body = parseRequest(kind.createBody, request.body);
    const result = await service.create(contextOf(request), parentId, body);

    if (!result.ok) {
      throw refusal(result, noun, kind.parent.noun);
    }

    // The caller is an owner or operator, who sees every owner.
    return reply.code(201).send({ [responseKey]: result.record });
  });

  scope.get(oneUrl, async (request) => {
    const record = await service.find(contextOf(request), readId(request));

    if (!record) {
      throw notFound(`${noun} not found.`);
    }

    return { [responseKey]: maskOwner(request, record) };
  });

  scope.patch(oneUrl, write, async (request) => {
    const id = readId(request);
    const changes = parseRequest(kind.updateBody, request.body);
    const result = await service.update(contextOf(request), id, changes);

    if (!result.ok) {
      throw refusal(result, noun, noun);
    }

    return { [responseKey]: result.record };
  });

  scope.delete(oneUrl, write, async (request, reply) => {
    const result = await service.remove(contextOf(request), readId(request));

    if (!result.ok) {
      throw refusal(result, noun, noun);
    }

    return reply.code(204).send();
  });

  for (const command of kind.commands) {
    scope.post(`${oneUrl}/${command}`, write, async (request) => {
      const id = readId(request);
      // No body records a result with no evidence.
      const evidence = kind.evidenceCommands?.includes(command)
        ? parseRequest(readinessResultBodySchema, request.body ?? {})
        : undefined;
      const result = await service.command(
        contextOf(request),
        id,
        command,
        evidence,
      );

      if (!result.ok) {
        throw refusal(result, noun, noun);
      }

      return { [responseKey]: result.record };
    });
  }
}

/**
 * The readiness check routes under `/v1/orgs/:orgSlug`. Call this inside the
 * scoped plugin of `registerOrganizationRoutes`, so the tenant guards have run.
 */
export function registerReadinessCheckRoutes(
  scope: FastifyInstance,
  { readinessChecks }: ReadinessCheckRoutesOptions,
): void {
  registerRecordRoutes(scope, readinessChecks, {
    collection: 'readiness-checks',
    responseKey: 'readinessCheck',
    noun: 'Readiness check',
    parent: { path: 'checkpoints', noun: 'Checkpoint' },
    parentParam: 'checkpointId',
    idParam: 'checkId',
    createBody: createReadinessCheckBodySchema,
    updateBody: updateReadinessCheckBodySchema,
    commands: readinessCheckCommands,
    evidenceCommands: ['pass', 'fail'],
    cursorLength: 2,
    keyOf: (check) => [check.title, check.id],
    readKey: ([title, id]) =>
      uuid.safeParse(id).success ? ([title!, id!] as const) : null,
  });
}

/** The decision routes, under the same conditions. */
export function registerDecisionRoutes(
  scope: FastifyInstance,
  { decisions }: DecisionRoutesOptions,
): void {
  registerRecordRoutes(scope, decisions, {
    collection: 'decisions',
    responseKey: 'decision',
    noun: 'Decision',
    parent: { path: 'initiatives', noun: 'Initiative' },
    parentParam: 'initiativeId',
    idParam: 'decisionId',
    createBody: createDecisionBodySchema,
    updateBody: updateDecisionBodySchema,
    commands: decisionCommands,
    cursorLength: 3,
    keyOf: (decision) => [
      decision.dueDate ?? noDueDateKey,
      decision.title,
      decision.id,
    ],
    readKey: ([dueDate, title, id]) =>
      calendarDate.safeParse(dueDate).success && uuid.safeParse(id).success
        ? ([dueDate!, title!, id!] as const)
        : null,
  });
}
