import {
  attachmentDownloadResponseSchema,
  attachmentListResponseSchema,
  attachmentResponseSchema,
  attachmentUploadResponseSchema,
  createAttachmentBodySchema,
} from './attachments.js';
import { z } from 'zod';

import { errorBodySchema } from './errors.js';
import { activityPageSchema, activityQuerySchema } from './activity.js';
import { deliveryMapResponseSchema } from './delivery-map.js';
import { nextActionsResponseSchema } from './next-actions.js';
import {
  notificationPageSchema,
  notificationPreferencesResponseSchema,
  readAllNotificationsBodySchema,
  updateNotificationPreferencesBodySchema,
} from './notifications.js';
import {
  createInitiativeBodySchema,
  initiativePageSchema,
  initiativeResponseSchema,
  updateInitiativeBodySchema,
} from './initiatives.js';
import { meResponseSchema } from './me.js';
import {
  createOrganizationBodySchema,
  organizationListResponseSchema,
  organizationMemberPageSchema,
  organizationResponseSchema,
  organizationSlugSchema,
} from './organizations.js';
import {
  createInvitationBodySchema,
  invitationAcceptedResponseSchema,
  invitationOfferResponseSchema,
  invitationPageSchema,
  invitationResponseSchema,
  invitationTokenBodySchema,
} from './invitations.js';
import {
  formerMemberPageSchema,
  memberDetailsResponseSchema,
  memberResponseSchema,
  updateMemberBodySchema,
} from './members.js';
import { deleteRecordQuerySchema } from './concurrent-edit.js';
import { pageQuerySchema } from './pagination.js';
import {
  checkpointPageSchema,
  checkpointResponseSchema,
  createCheckpointBodySchema,
  updateCheckpointBodySchema,
} from './checkpoints.js';
import {
  checkpointDependencyPageSchema,
  createDependencyBodySchema,
  dependencyResponseSchema,
} from './dependencies.js';
import {
  createDecisionBodySchema,
  checkpointReadinessResponseSchema,
  createReadinessCheckBodySchema,
  initiativeReadinessResponseSchema,
  decisionPageSchema,
  decisionResponseSchema,
  readinessCheckPageSchema,
  readinessCheckResponseSchema,
  readinessResultBodySchema,
  readinessReviewPageSchema,
  updateDecisionBodySchema,
  updateReadinessCheckBodySchema,
  type DecisionCommand,
  type ReadinessCheckCommand,
} from './readiness.js';
import {
  createWorkstreamBodySchema,
  updateWorkstreamBodySchema,
  workstreamPageSchema,
  workstreamResponseSchema,
} from './workstreams.js';

/**
 * The OpenAPI 3.1 document for `/v1`, built from the schemas in this package.
 * `pnpm openapi:generate` writes it to `openapi/v1.json`, and CI fails when
 * that committed file differs from what this code produces.
 *
 * Breaking changes go in a new `/v2` and a new `openapi/v2.json`. While the API
 * is unreleased, `info.version` stays at 0.1.0 and the document changes freely.
 */
export const openApiDocumentVersion = '0.1.0';

type JsonObject = Record<string, unknown>;

export type HttpMethod = 'get' | 'post' | 'patch' | 'delete';

export interface OpenApiDocument {
  readonly openapi: '3.1.0';
  readonly info: JsonObject;
  readonly servers: readonly JsonObject[];
  readonly tags: readonly JsonObject[];
  readonly security: readonly JsonObject[];
  readonly paths: Readonly<
    Record<string, Partial<Record<HttpMethod, JsonObject>>>
  >;
  readonly components: JsonObject;
}

// Request and response shapes here have no transforms, so what a client sends
// is what the server reads. "input" also leaves objects open (no
// `additionalProperties: false`), so adding a response field later is not a
// breaking change for clients generated from this document. A request body
// that refuses keys it does not know is a strict object and says so.
const jsonSchemaOptions = {
  target: 'draft-2020-12',
  io: 'input',
  unrepresentable: 'throw',
} as const;

/** Strips what zod adds that OpenAPI components do not need. */
function tidy<Value>(node: Value): Value {
  if (Array.isArray(node)) {
    return node.map((item) => tidy(item)) as Value;
  }

  if (node && typeof node === 'object') {
    const entries = Object.entries(node as JsonObject).filter(
      ([key]) => key !== '$schema' && key !== '$id',
    );
    const format = (node as JsonObject).format;
    // `format: uuid`, `email`, `date`, and `date-time` say it all; zod's long
    // regular expressions only get in the way of generated clients.
    const dropPattern =
      format === 'uuid' ||
      format === 'email' ||
      format === 'date' ||
      format === 'date-time';

    return Object.fromEntries(
      entries
        .filter(([key]) => !(dropPattern && key === 'pattern'))
        .map(([key, value]) => [key, tidy(value)]),
    ) as Value;
  }

  return node;
}

function componentSchemas(): JsonObject {
  const { schemas } = z.toJSONSchema(z.globalRegistry, {
    ...jsonSchemaOptions,
    uri: (id) => `#/components/schemas/${id}`,
  });

  return Object.fromEntries(
    Object.entries(schemas)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, schema]) => [id, tidy(schema)]),
  );
}

/** A reference to a schema that was given an `id` with `.meta({ id })`. */
function schemaRef(schema: z.ZodType): JsonObject {
  const id = z.globalRegistry.get(schema)?.id;

  if (!id) {
    throw new Error('A schema used in an operation needs .meta({ id }).');
  }

  return { $ref: `#/components/schemas/${id}` };
}

const jsonContent = (schema: JsonObject, example?: unknown): JsonObject => ({
  'application/json': { schema, ...(example ? { example } : {}) },
});

const requestIdHeader: JsonObject = {
  $ref: '#/components/headers/RequestId',
};

function errorResponse(
  description: string,
  code: string,
  message: string,
  fields?: { path: string; code: string }[],
): JsonObject {
  return {
    description,
    headers: { 'x-request-id': requestIdHeader },
    content: jsonContent(schemaRef(errorBodySchema), {
      error: {
        code,
        message,
        correlationId: '0f8fad5b-d9cb-469f-a165-70867728950e',
        ...(fields ? { fields } : {}),
      },
    }),
  };
}

/** Every error an operation can answer with, by the name of its component. */
const errorResponses = {
  ValidationFailed: errorResponse(
    'The request is not valid. `fields` says which fields and why.',
    'validation_failed',
    'The request is not valid.',
    [{ path: 'slug', code: 'invalid_format' }],
  ),
  Unauthenticated: errorResponse(
    'There is no valid session. Sign in and try again.',
    'unauthenticated',
    'Authentication is required.',
  ),
  Forbidden: errorResponse(
    'The caller is a member of the organization, but their role does not allow this action. Roles are listed from highest to lowest in `MembershipRole`.',
    'forbidden',
    'Your role does not allow this action.',
  ),
  NotFound: errorResponse(
    'Nothing is there. Also the answer for an organization the caller is not a member of, so that whether it exists is not revealed.',
    'not_found',
    'Organization not found.',
  ),
  SlugTaken: errorResponse(
    'Another organization already uses that slug (`slug_taken`).',
    'slug_taken',
    'That slug is already in use.',
  ),
  InvalidStatusChange: errorResponse(
    'The command does not apply to the record as it is now, for example completing a cancelled checkpoint (`invalid_status_change`). A command that would leave the status as it is does nothing and succeeds.',
    'invalid_status_change',
    'The checkpoint is cancelled, so that change does not apply.',
  ),
  ChangedElsewhere: errorResponse(
    'Someone else changed this after the caller read it (`changed_elsewhere`). Nothing was written; `fields` names the clashes of an update.',
    'changed_elsewhere',
    'Someone else changed this since you read it. Nothing was changed.',
  ),
  AttachmentLimitReached: errorResponse(
    'The checkpoint already holds as many files as it may (`attachment_limit_reached`).',
    'attachment_limit_reached',
    'A checkpoint holds at most 20 files.',
  ),
  AlreadyMemberOrWaiting: errorResponse(
    'The address belongs to a member (`already_member`), has an invitation the caller may not replace (`invitation_waiting`), or the organization has as many waiting invitations as it may (`too_many_invitations`).',
    'already_member',
    'That address already belongs to a member.',
  ),
  InvitationLimitReached: errorResponse(
    'No more invitation emails can be sent today: by the caller (`invitation_sender_limit`) or to that address (`invitation_address_limit`).',
    'invitation_sender_limit',
    'You cannot send more invitation emails today.',
  ),
  EmailNotSent: errorResponse(
    'The email could not be sent, or that could not be told, so nothing was saved (`email_not_sent`).',
    'email_not_sent',
    'The invitation email could not be sent.',
  ),
  InvitationInvalid: errorResponse(
    'No waiting invitation has this token: it was used or withdrawn, has expired, or never existed (`invitation_invalid`).',
    'invitation_invalid',
    'This invitation is no longer valid.',
  ),
  InvitationForOtherAddress: errorResponse(
    'The invitation is for another address than the one the caller signed in with (`invitation_for_other_address`).',
    'invitation_for_other_address',
    'This invitation was sent to another address.',
  ),
  LastOwner: errorResponse(
    'The organization would be left without an owner (`last_owner`).',
    'last_owner',
    'An organization needs at least one owner.',
  ),
  PayloadTooLarge: errorResponse(
    'The request body is larger than the server accepts.',
    'payload_too_large',
    'The request body is too large.',
  ),
  UnsupportedMediaType: errorResponse(
    'Send the body as `application/json`.',
    'unsupported_media_type',
    'The content type is not supported.',
  ),
  InternalError: errorResponse(
    'Something went wrong on the server. Quote the correlation id when reporting it.',
    'internal_error',
    'Something went wrong.',
  ),
} as const;

type ErrorName = keyof typeof errorResponses;

interface OperationSpec {
  readonly method: HttpMethod;
  /** In OpenAPI form: `/v1/orgs/{orgSlug}`. */
  readonly path: string;
  readonly operationId: string;
  readonly summary: string;
  readonly description?: string;
  readonly tag: string;
  readonly pathParameters?: readonly string[];
  readonly paginated?: boolean;
  /** The query string of a list that takes more than `limit` and `cursor`; it replaces the plain page parameters. */
  readonly query?: z.ZodObject;
  readonly requestBody?: z.ZodType;
  readonly success:
    | {
        readonly status: '200' | '201';
        readonly description: string;
        readonly schema: z.ZodType;
      }
    // A stream of server-sent events.
    | {
        readonly status: '200';
        readonly description: string;
        readonly mediaType: 'text/event-stream';
        readonly schema?: undefined;
      }
    // No body.
    | {
        readonly status: '204';
        readonly description: string;
        readonly schema?: undefined;
      };
  readonly errors: readonly ErrorName[];
}

/**
 * The operations of a readiness check or a decision, which differ only in
 * names and schemas: list and create under the parent, then read, change,
 * delete, and the status commands by the record's own id.
 */
function recordOperations({
  noun,
  nouns,
  name,
  tag,
  parent,
  parentNoun,
  collection,
  idParameter,
  listNote,
  writeNote,
  commandNotes,
  commandErrors,
  schemas,
}: {
  noun: string;
  nouns: string;
  name: string;
  tag: string;
  parent: string;
  parentNoun: string;
  collection: string;
  idParameter: string;
  listNote: string;
  writeNote: string;
  commandNotes: Readonly<Record<string, string>>;
  commandErrors: OperationSpec['errors'];
  schemas: {
    create: z.ZodType;
    result?: z.ZodType;
    readonly update: z.ZodType;
    response: z.ZodType;
    page: z.ZodType;
  };
}): OperationSpec[] {
  const parentPath = `/v1/orgs/{orgSlug}/${parent}s/{${parent}Id}/${collection}`;
  const onePath = `/v1/orgs/{orgSlug}/${collection}/{${idParameter}}`;
  const parentParameters = ['orgSlug', `${parent}Id`];
  const oneParameters = ['orgSlug', idParameter];
  const writes = [
    'ValidationFailed',
    'Unauthenticated',
    'Forbidden',
    'NotFound',
    'PayloadTooLarge',
    'UnsupportedMediaType',
  ] as const;
  const one = (status: '200' | '201', description: string) => ({
    status,
    description,
    schema: schemas.response,
  });

  return [
    {
      method: 'get',
      path: parentPath,
      operationId: `list${name}s`,
      summary: `List the ${nouns} of ${parentNoun}`,
      description: `Every member of the organization may read them. ${listNote}`,
      tag,
      pathParameters: parentParameters,
      paginated: true,
      success: { status: '200', description: 'A page.', schema: schemas.page },
      errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
    },
    {
      method: 'post',
      path: parentPath,
      operationId: `create${name}`,
      summary: `Create a ${noun}`,
      description: `Owners and operators only. ${writeNote}`,
      tag,
      pathParameters: parentParameters,
      requestBody: schemas.create,
      success: one('201', `The ${noun} that was created.`),
      errors: writes,
    },
    {
      method: 'get',
      path: onePath,
      operationId: `get${name}`,
      summary: `Get a ${noun}`,
      description: 'Every member of the organization may read it.',
      tag,
      pathParameters: oneParameters,
      success: one('200', `The ${noun}.`),
      errors: ['Unauthenticated', 'NotFound'],
    },
    {
      method: 'patch',
      path: onePath,
      operationId: `update${name}`,
      summary: `Change a ${noun}`,
      description: `Owners and operators only. Send only the fields that change. When nothing would change, nothing is written. ${writeNote}`,
      tag,
      pathParameters: oneParameters,
      requestBody: schemas.update,
      success: one('200', `The ${noun} after the change.`),
      errors: [...writes, 'ChangedElsewhere'],
    },
    {
      method: 'delete',
      path: onePath,
      operationId: `delete${name}`,
      summary: `Delete a ${noun}`,
      description:
        'Owners and operators only. For a record made by mistake; the activity history keeps it.',
      tag,
      pathParameters: oneParameters,
      query: deleteRecordQuerySchema,
      success: { status: '204', description: 'Deleted.' },
      errors: [
        'ValidationFailed',
        'Unauthenticated',
        'Forbidden',
        'NotFound',
        'ChangedElsewhere',
      ],
    },
    ...Object.entries(commandNotes).map(([command, note]): OperationSpec => ({
      ...(schemas.result && command !== 'reset'
        ? { requestBody: schemas.result }
        : {}),
      method: 'post',
      path: `${onePath}/${command}`,
      operationId: `${command}${name}`,
      summary: `${command[0]!.toUpperCase()}${command.slice(1)} a ${noun}`,
      description:
        schemas.result && command !== 'reset'
          ? `Owners and operators, and a contributor who owns the ${noun}. ${note} Every result is recorded as an activity event for the caller, a repeat included.`
          : `Owners and operators only. No body. ${note} A change is recorded as an activity event for the caller.`,
      tag,
      pathParameters: oneParameters,
      success: one('200', `The ${noun} after the command.`),
      // A command with a body can also refuse it.
      errors:
        schemas.result && command !== 'reset'
          ? ['ValidationFailed', ...commandErrors]
          : commandErrors,
    })),
  ];
}

const ownerNote =
  'A named owner must be an active member (`not_active_member` on `ownerUserId`). Each change is recorded as an activity event for the caller.';

const readinessCheckNotes: Record<ReadinessCheckCommand, string> = {
  pass: 'Sets the outcome to `passed` and replaces the recorded evidence with the body. On one already `passed` it is a retest.',
  fail: 'Sets the outcome to `failed` and replaces the recorded evidence with the body. On one already `failed` it is a retest.',
  reset:
    'Sets the outcome back to `pending` and keeps the recorded evidence; one already `pending` stays as it is.',
};

const decisionNotes: Record<DecisionCommand, string> = {
  decide:
    '`open` to `decided`; one already `decided` stays as it is. From `cancelled` it is refused.',
  cancel:
    '`open` to `cancelled`; one already `cancelled` stays as it is. From `decided` it is refused.',
  reopen:
    '`decided` or `cancelled` to `open`; one already `open` stays as it is.',
};

const operations: readonly OperationSpec[] = [
  {
    method: 'get',
    path: '/v1/me',
    operationId: 'getMe',
    summary: 'Get the signed-in user',
    tag: 'Account',
    success: {
      status: '200',
      description: 'The user the session belongs to.',
      schema: meResponseSchema,
    },
    errors: ['Unauthenticated'],
  },
  {
    method: 'get',
    path: '/v1/orgs',
    operationId: 'listOrganizations',
    summary: "List the caller's organizations",
    description:
      'Every organization the caller is an active member of, with their role in each.',
    tag: 'Organizations',
    success: {
      status: '200',
      description: "The caller's organizations.",
      schema: organizationListResponseSchema,
    },
    errors: ['Unauthenticated'],
  },
  {
    method: 'post',
    path: '/v1/orgs',
    operationId: 'createOrganization',
    summary: 'Create an organization',
    description: 'The caller becomes its owner.',
    tag: 'Organizations',
    requestBody: createOrganizationBodySchema,
    success: {
      status: '201',
      description: 'The new organization.',
      schema: organizationResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'SlugTaken',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}',
    operationId: 'getOrganization',
    summary: 'Get an organization',
    tag: 'Organizations',
    pathParameters: ['orgSlug'],
    success: {
      status: '200',
      description: "The organization, with the caller's role in it.",
      schema: organizationResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/members',
    operationId: 'listOrganizationMembers',
    summary: 'List the members of an organization',
    description:
      'Active members ordered by name, then email. Owners and operators only.',
    tag: 'Organizations',
    pathParameters: ['orgSlug'],
    paginated: true,
    success: {
      status: '200',
      description: 'One page of members.',
      schema: organizationMemberPageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'Forbidden', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/former-members',
    operationId: 'listFormerMembers',
    summary: 'Name the former members who are still on record',
    description:
      'Those removed, or who left, and are still named: an owner or assignee of something, or who added a file or recorded a result. Ordered by user id. Owners and operators only.',
    tag: 'Organizations',
    pathParameters: ['orgSlug'],
    paginated: true,
    success: {
      status: '200',
      description: 'One page of former members.',
      schema: formerMemberPageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'Forbidden', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/members/{userId}',
    operationId: 'getOrganizationMember',
    summary: 'Get a member, and what the caller may do about them',
    description:
      'Owners and operators may ask about anyone; others only about themselves.',
    tag: 'Organizations',
    pathParameters: ['orgSlug', 'userId'],
    success: {
      status: '200',
      description: 'The member.',
      schema: memberDetailsResponseSchema,
    },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound'],
  },
  {
    method: 'patch',
    path: '/v1/orgs/{orgSlug}/members/{userId}',
    operationId: 'updateOrganizationMember',
    summary: "Change a member's role",
    description:
      'Owners give any role to anyone; operators switch contributors and viewers. The last owner keeps the role. Waiting invitations the member sent and may no longer send are withdrawn. The same role again changes nothing.',
    tag: 'Organizations',
    pathParameters: ['orgSlug', 'userId'],
    requestBody: updateMemberBodySchema,
    success: {
      status: '200',
      description: 'The member, with the role.',
      schema: memberResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'LastOwner',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'delete',
    path: '/v1/orgs/{orgSlug}/members/{userId}',
    operationId: 'removeOrganizationMember',
    summary: 'Remove a member, or leave',
    description:
      'Anyone may remove themselves; owners remove anyone, operators contributors and viewers. The last owner stays. The member loses access at once, is taken off their unfinished work, and the invitations they sent are withdrawn. Finished work keeps their name.',
    tag: 'Organizations',
    pathParameters: ['orgSlug', 'userId'],
    success: { status: '204', description: 'Removed.' },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound', 'LastOwner'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/invitations',
    operationId: 'listInvitations',
    summary: 'List the invitations that wait',
    description:
      'Invitations not yet accepted, withdrawn, or expired, by address, with the roles the caller may invite. Owners and operators only.',
    tag: 'Organizations',
    pathParameters: ['orgSlug'],
    paginated: true,
    success: {
      status: '200',
      description: 'One page of invitations.',
      schema: invitationPageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'Forbidden', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/invitations',
    operationId: 'createInvitation',
    summary: 'Invite someone by email',
    description:
      'Emails a link that works once, only for this address, for 7 days. A new invitation replaces the one waiting for the address. Owners invite with any role; operators only contributors and viewers. Limited to 20 emails a day for each caller, 3 to each address, and 50 waiting invitations for the organization.',
    tag: 'Organizations',
    pathParameters: ['orgSlug'],
    requestBody: createInvitationBodySchema,
    success: {
      status: '201',
      description: 'The invitation that now waits.',
      schema: invitationResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'AlreadyMemberOrWaiting',
      'InvitationLimitReached',
      'EmailNotSent',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'delete',
    path: '/v1/orgs/{orgSlug}/invitations/{invitationId}',
    operationId: 'withdrawInvitation',
    summary: 'Withdraw an invitation',
    description:
      'Its link stops working. Owners withdraw any; operators only invitations for contributors and viewers.',
    tag: 'Organizations',
    pathParameters: ['orgSlug', 'invitationId'],
    success: { status: '204', description: 'Withdrawn.' },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/invitations/lookup',
    operationId: 'lookUpInvitation',
    summary: 'See what an invitation offers',
    description:
      'For the signed-in person the invitation was sent to. The token goes in the body, never in a path.',
    tag: 'Account',
    requestBody: invitationTokenBodySchema,
    success: {
      status: '200',
      description: 'The organization and the role.',
      schema: invitationOfferResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'InvitationForOtherAddress',
      'InvitationInvalid',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'post',
    path: '/v1/invitations/accept',
    operationId: 'acceptInvitation',
    summary: 'Accept an invitation',
    description: 'The signed-in person becomes a member, once.',
    tag: 'Account',
    requestBody: invitationTokenBodySchema,
    success: {
      status: '200',
      description: 'The organization joined.',
      schema: invitationAcceptedResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'InvitationForOtherAddress',
      'InvitationInvalid',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/initiatives',
    operationId: 'listInitiatives',
    summary: 'List the initiatives of an organization',
    description:
      'Ordered by name, then id. Every member of the organization may list them.',
    tag: 'Initiatives',
    pathParameters: ['orgSlug'],
    paginated: true,
    success: {
      status: '200',
      description: 'One page of initiatives.',
      schema: initiativePageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/initiatives',
    operationId: 'createInitiative',
    summary: 'Create an initiative',
    description:
      'Owners and operators only. The server chooses the id. The creation is recorded as an activity event for the caller.',
    tag: 'Initiatives',
    pathParameters: ['orgSlug'],
    requestBody: createInitiativeBodySchema,
    success: {
      status: '201',
      description: 'The new initiative.',
      schema: initiativeResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}',
    operationId: 'getInitiative',
    summary: 'Get an initiative',
    description: 'Every member of the organization may read it.',
    tag: 'Initiatives',
    pathParameters: ['orgSlug', 'initiativeId'],
    success: {
      status: '200',
      description: 'The initiative.',
      schema: initiativeResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'patch',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}',
    operationId: 'updateInitiative',
    summary: 'Change an initiative',
    description:
      'Owners and operators only. Send only the fields that change; `null` clears a date or the owner. A date is checked against the one already stored. When nothing would change, nothing is written. Each change is recorded as an activity event for the caller.',
    tag: 'Initiatives',
    pathParameters: ['orgSlug', 'initiativeId'],
    requestBody: updateInitiativeBodySchema,
    success: {
      status: '200',
      description: 'The initiative after the change.',
      schema: initiativeResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'PayloadTooLarge',
      'UnsupportedMediaType',
      'ChangedElsewhere',
    ],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}/workstreams',
    operationId: 'listWorkstreams',
    summary: 'List the workstreams of an initiative',
    description:
      'Ordered by name, then id. Every member of the organization may list them, but only owners and operators see who owns each one; anyone else sees an owner only on a workstream they own.',
    tag: 'Workstreams',
    pathParameters: ['orgSlug', 'initiativeId'],
    paginated: true,
    success: {
      status: '200',
      description: 'One page of workstreams.',
      schema: workstreamPageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}/workstreams',
    operationId: 'createWorkstream',
    summary: 'Create a workstream in an initiative',
    description:
      'Owners and operators only. The server chooses the id. The creation is recorded as an activity event for the caller.',
    tag: 'Workstreams',
    pathParameters: ['orgSlug', 'initiativeId'],
    requestBody: createWorkstreamBodySchema,
    success: {
      status: '201',
      description: 'The new workstream.',
      schema: workstreamResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}/workstreams/{workstreamId}',
    operationId: 'getWorkstream',
    summary: 'Get a workstream',
    description:
      'Every member of the organization may read it, but only owners and operators see who owns it; anyone else sees the owner only on a workstream they own. A workstream that belongs to a different initiative than the one in the path is a `404`.',
    tag: 'Workstreams',
    pathParameters: ['orgSlug', 'initiativeId', 'workstreamId'],
    success: {
      status: '200',
      description: 'The workstream.',
      schema: workstreamResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'patch',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}/workstreams/{workstreamId}',
    operationId: 'updateWorkstream',
    summary: 'Change a workstream',
    description:
      'Owners and operators only. Send only the fields that change; `null` clears the owner. When nothing would change, nothing is written. Each change is recorded as an activity event for the caller. A workstream never moves to another initiative.',
    tag: 'Workstreams',
    pathParameters: ['orgSlug', 'initiativeId', 'workstreamId'],
    requestBody: updateWorkstreamBodySchema,
    success: {
      status: '200',
      description: 'The workstream after the change.',
      schema: workstreamResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'PayloadTooLarge',
      'UnsupportedMediaType',
      'ChangedElsewhere',
    ],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}/workstreams/{workstreamId}/checkpoints',
    operationId: 'listCheckpoints',
    summary: 'List the checkpoints of a workstream',
    description:
      'Ordered by due date (checkpoints with no due date last), then title, then id. Every member of the organization may list them, but only owners and operators see who is assigned to each one; anyone else sees only themselves, on a checkpoint they are assigned to.',
    tag: 'Checkpoints',
    pathParameters: ['orgSlug', 'initiativeId', 'workstreamId'],
    paginated: true,
    success: {
      status: '200',
      description: 'One page of checkpoints.',
      schema: checkpointPageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}/workstreams/{workstreamId}/checkpoints',
    operationId: 'createCheckpoint',
    summary: 'Create a checkpoint in a workstream',
    description:
      'Owners and operators only. The server chooses the id, and the checkpoint starts as `not_started`. Every assignee must be an active member of the organization (`not_active_member` on `assigneeUserIds`). The creation is recorded as an activity event for the caller.',
    tag: 'Checkpoints',
    pathParameters: ['orgSlug', 'initiativeId', 'workstreamId'],
    requestBody: createCheckpointBodySchema,
    success: {
      status: '201',
      description: 'The new checkpoint.',
      schema: checkpointResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}',
    operationId: 'getCheckpoint',
    summary: 'Get a checkpoint',
    description:
      'Every member of the organization may read it, but only owners and operators see who is assigned; anyone else sees only themselves, when they are assigned.',
    tag: 'Checkpoints',
    pathParameters: ['orgSlug', 'checkpointId'],
    success: {
      status: '200',
      description: 'The checkpoint.',
      schema: checkpointResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'patch',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}',
    operationId: 'updateCheckpoint',
    summary: 'Change a checkpoint',
    description:
      'Owners and operators only. Send only the fields that change; `null` clears the due date, and a list replaces the assignees. A newly named assignee must be an active member (`not_active_member` on `assigneeUserIds`). When nothing would change, nothing is written. Each change is recorded as an activity event for the caller. The status and the workstream never change here; see the status commands.',
    tag: 'Checkpoints',
    pathParameters: ['orgSlug', 'checkpointId'],
    requestBody: updateCheckpointBodySchema,
    success: {
      status: '200',
      description: 'The checkpoint after the change.',
      schema: checkpointResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'PayloadTooLarge',
      'UnsupportedMediaType',
      'ChangedElsewhere',
    ],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}/start',
    operationId: 'startCheckpoint',
    summary: 'Start a checkpoint',
    description:
      'Owners and operators only. No body. `not_started` to `in_progress`. A checkpoint that is already `in_progress` stays as it is and nothing is written. From `completed` or `cancelled` it is refused; use `reopen`. A change is recorded as an activity event for the caller.',
    tag: 'Checkpoints',
    pathParameters: ['orgSlug', 'checkpointId'],
    success: {
      status: '200',
      description: 'The checkpoint after the command.',
      schema: checkpointResponseSchema,
    },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound', 'InvalidStatusChange'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}/complete',
    operationId: 'completeCheckpoint',
    summary: 'Complete a checkpoint',
    description:
      "Owners and operators only. No body. `not_started` or `in_progress` to `completed`, which sets `completedAt`. A checkpoint that is already `completed` stays as it is and nothing is written. From `cancelled` it is refused; use `reopen` first. Completing does not look at the checkpoint's dependencies. A change is recorded as an activity event for the caller.",
    tag: 'Checkpoints',
    pathParameters: ['orgSlug', 'checkpointId'],
    success: {
      status: '200',
      description: 'The checkpoint after the command.',
      schema: checkpointResponseSchema,
    },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound', 'InvalidStatusChange'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}/reopen',
    operationId: 'reopenCheckpoint',
    summary: 'Reopen a checkpoint',
    description:
      'Owners and operators only. No body. `completed` or `cancelled` to `in_progress`, which clears `completedAt`. A checkpoint that is already open (`not_started` or `in_progress`) stays as it is and nothing is written. A change is recorded as an activity event for the caller.',
    tag: 'Checkpoints',
    pathParameters: ['orgSlug', 'checkpointId'],
    success: {
      status: '200',
      description: 'The checkpoint after the command.',
      schema: checkpointResponseSchema,
    },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound', 'InvalidStatusChange'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}/cancel',
    operationId: 'cancelCheckpoint',
    summary: 'Cancel a checkpoint',
    description:
      'Owners and operators only. No body. `not_started` or `in_progress` to `cancelled`, for a checkpoint that no longer applies. A checkpoint that is already `cancelled` stays as it is and nothing is written. From `completed` it is refused; use `reopen` first. A change is recorded as an activity event for the caller.',
    tag: 'Checkpoints',
    pathParameters: ['orgSlug', 'checkpointId'],
    success: {
      status: '200',
      description: 'The checkpoint after the command.',
      schema: checkpointResponseSchema,
    },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound', 'InvalidStatusChange'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}/dependencies',
    operationId: 'listCheckpointDependencies',
    summary: 'List what blocks a checkpoint and what it blocks',
    description:
      'Every member of the organization may read it. What blocks the checkpoint comes first, then what it blocks. The other checkpoint may be in another initiative. Completed checkpoints stay listed; see each `status`.',
    tag: 'Dependencies',
    pathParameters: ['orgSlug', 'checkpointId'],
    paginated: true,
    success: {
      status: '200',
      description: 'One page of dependencies.',
      schema: checkpointDependencyPageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/dependencies',
    operationId: 'addDependency',
    summary: 'Make one checkpoint block another',
    description:
      'Owners and operators only. The two checkpoints may be in different initiatives of the organization. Refused on `toCheckpointId` with `self_dependency`, `duplicate_dependency`, or `would_create_cycle`. A checkpoint that is not in the organization is a `404`. The new edge is recorded as an activity event for the caller.',
    tag: 'Dependencies',
    pathParameters: ['orgSlug'],
    requestBody: createDependencyBodySchema,
    success: {
      status: '201',
      description: 'The new dependency.',
      schema: dependencyResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'delete',
    path: '/v1/orgs/{orgSlug}/dependencies/{dependencyId}',
    operationId: 'removeDependency',
    summary: 'Remove a dependency',
    description:
      'Owners and operators only. The checkpoints stay. The removal is recorded as an activity event for the caller.',
    tag: 'Dependencies',
    pathParameters: ['orgSlug', 'dependencyId'],
    success: { status: '204', description: 'The dependency is gone.' },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound'],
  },
  ...recordOperations({
    noun: 'readiness check',
    nouns: 'readiness checks',
    name: 'ReadinessCheck',
    tag: 'Readiness checks',
    parent: 'checkpoint',
    parentNoun: 'a checkpoint',
    collection: 'readiness-checks',
    idParameter: 'checkId',
    listNote: 'Ordered by title, then id.',
    writeNote: ownerNote,
    commandNotes: readinessCheckNotes,
    commandErrors: ['Unauthenticated', 'Forbidden', 'NotFound'],
    schemas: {
      create: createReadinessCheckBodySchema,
      update: updateReadinessCheckBodySchema,
      result: readinessResultBodySchema,
      response: readinessCheckResponseSchema,
      page: readinessCheckPageSchema,
    },
  }),
  ...recordOperations({
    noun: 'decision',
    nouns: 'decisions',
    name: 'Decision',
    tag: 'Decisions',
    parent: 'initiative',
    parentNoun: 'an initiative',
    collection: 'decisions',
    idParameter: 'decisionId',
    listNote: 'Ordered by due date (none last), then title, then id.',
    writeNote: ownerNote,
    commandNotes: decisionNotes,
    commandErrors: [
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'InvalidStatusChange',
    ],
    schemas: {
      create: createDecisionBodySchema,
      update: updateDecisionBodySchema,
      response: decisionResponseSchema,
      page: decisionPageSchema,
    },
  }),
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/readiness-checks/{checkId}/reviews',
    operationId: 'listReadinessReviews',
    summary: 'List the reviews of a readiness check',
    description:
      'Who passed, failed, or reset it, on which version, newest first. Every member of the organization may read them; who reviewed is shown to owners and operators, and to the reviewer. Deleting a check removes this view, not the activity history.',
    tag: 'Readiness checks',
    pathParameters: ['orgSlug', 'checkId'],
    paginated: true,
    success: {
      status: '200',
      description: 'A page.',
      schema: readinessReviewPageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}/readiness',
    operationId: 'getCheckpointReadiness',
    summary: 'Get the readiness of a checkpoint',
    description:
      'Every member of the organization may read it. Worked out from the records on each request: a completed or cancelled checkpoint is `closed`; a failed check or an unfinished blocker makes it `blocked`; each reason names the record that causes it.',
    tag: 'Readiness',
    pathParameters: ['orgSlug', 'checkpointId'],
    success: {
      status: '200',
      description: 'The summary.',
      schema: checkpointReadinessResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}/readiness',
    operationId: 'getInitiativeReadiness',
    summary: 'Get the readiness of an initiative',
    description:
      'Every member of the organization may read it. The reasons of its checkpoints, plus `at_risk` for an open decision or the initiative itself past its due date. A completed or cancelled initiative is `closed`.',
    tag: 'Readiness',
    pathParameters: ['orgSlug', 'initiativeId'],
    success: {
      status: '200',
      description: 'The summary.',
      schema: initiativeReadinessResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/initiatives/{initiativeId}/map',
    operationId: 'getDeliveryMap',
    summary: 'Get the delivery map of an initiative',
    description:
      'Its checkpoints with their dates, readiness level, and what each depends on, in one read. Every member of the organization may read it. At most 500 checkpoints, the most severe first, and 50 blockers of each; the response counts what it left out.',
    tag: 'Delivery map',
    pathParameters: ['orgSlug', 'initiativeId'],
    success: {
      status: '200',
      description: 'The map.',
      schema: deliveryMapResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/next-actions',
    operationId: 'listNextActions',
    summary: 'List what you should look at next',
    description:
      'Your own open work only, whatever your role: checkpoints assigned to you, readiness checks you own that have not passed, and open decisions you own. Work of a completed or cancelled checkpoint or initiative is left out. At most 100 items.',
    tag: 'Next actions',
    pathParameters: ['orgSlug'],
    success: {
      status: '200',
      description: 'The queue.',
      schema: nextActionsResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/notifications',
    operationId: 'listNotifications',
    summary: 'List your notifications',
    description: 'Your own only, whatever your role, newest first.',
    tag: 'Notifications',
    pathParameters: ['orgSlug'],
    paginated: true,
    success: {
      status: '200',
      description: 'One page of your notifications.',
      schema: notificationPageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/notifications/{notificationId}/read',
    operationId: 'readNotification',
    summary: 'Mark one of your notifications read',
    description:
      'No body. Repeating it keeps the first time. Another member’s notification is a `404`.',
    tag: 'Notifications',
    pathParameters: ['orgSlug', 'notificationId'],
    success: { status: '204', description: 'It is read.' },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/notifications/read-all',
    operationId: 'readAllNotifications',
    summary: 'Mark your notifications read',
    description:
      'The one named by `readAllMarker` and those delivered before it; later ones stay unread.',
    tag: 'Notifications',
    pathParameters: ['orgSlug'],
    requestBody: readAllNotificationsBodySchema,
    success: { status: '204', description: 'They are read.' },
    errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}/attachments',
    operationId: 'listAttachments',
    summary: 'List the files of a checkpoint',
    description:
      'Every member, oldest first; at most 20 `ready` files. The caller also gets their own that are `checking` or `refused`.',
    tag: 'Attachments',
    pathParameters: ['orgSlug', 'checkpointId'],
    success: {
      status: '200',
      description: 'The files.',
      schema: attachmentListResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/checkpoints/{checkpointId}/attachments',
    operationId: 'createAttachment',
    summary: 'Start uploading a file',
    description:
      'Answers with an address for one `PUT` of exactly this type and size; then call `complete`. Owners and operators on any checkpoint, contributors on those assigned to them.',
    tag: 'Attachments',
    pathParameters: ['orgSlug', 'checkpointId'],
    requestBody: createAttachmentBodySchema,
    success: {
      status: '201',
      description: 'Where to send the file.',
      schema: attachmentUploadResponseSchema,
    },
    errors: [
      'ValidationFailed',
      'Unauthenticated',
      'Forbidden',
      'NotFound',
      'AttachmentLimitReached',
      'PayloadTooLarge',
      'UnsupportedMediaType',
    ],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/attachments/{attachmentId}/complete',
    operationId: 'completeAttachment',
    summary: 'Confirm an upload',
    description:
      'Only whoever started it. The file is listed from then on; calling again changes nothing. `400` when it has not arrived. Where the server has a virus scanner, the answer is `checking` and the file is listed for others once it passes.',
    tag: 'Attachments',
    pathParameters: ['orgSlug', 'attachmentId'],
    success: {
      status: '200',
      description: 'The file.',
      schema: attachmentResponseSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'Forbidden', 'NotFound'],
  },
  {
    method: 'post',
    path: '/v1/orgs/{orgSlug}/attachments/{attachmentId}/cancel',
    operationId: 'cancelUpload',
    summary: 'Give up an upload that did not finish',
    description:
      'Only whoever started it, also to remove a file that is being checked or was refused. Its place among the files of the checkpoint is free again. `404` once the file is `ready`.',
    tag: 'Attachments',
    pathParameters: ['orgSlug', 'attachmentId'],
    success: { status: '204', description: 'The place is free.' },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/attachments/{attachmentId}/download',
    operationId: 'downloadAttachment',
    summary: 'Get an address that downloads a file',
    description:
      'Every member. The address works for a few minutes, for anyone who holds it.',
    tag: 'Attachments',
    pathParameters: ['orgSlug', 'attachmentId'],
    success: {
      status: '200',
      description: 'The address.',
      schema: attachmentDownloadResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'delete',
    path: '/v1/orgs/{orgSlug}/attachments/{attachmentId}',
    operationId: 'deleteAttachment',
    summary: 'Delete a file',
    description: 'Owners and operators only.',
    tag: 'Attachments',
    pathParameters: ['orgSlug', 'attachmentId'],
    success: { status: '204', description: 'The file is gone.' },
    errors: ['Unauthenticated', 'Forbidden', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/changes',
    operationId: 'watchChanges',
    summary: 'Be told when to read again',
    description:
      'Server-sent events. A `version` event, on connecting and whenever it differs, carries an opaque value: when it is not the one you last saw, something you can see may have changed, so read it again. Nothing is replayed, and reconnecting is enough to recover. The server ends the stream after a while; reconnect.',
    tag: 'Notifications',
    pathParameters: ['orgSlug'],
    success: {
      status: '200',
      description: 'The stream.',
      mediaType: 'text/event-stream',
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/notification-preferences',
    operationId: 'getNotificationPreferences',
    summary: 'Read which notifications you want',
    tag: 'Notifications',
    pathParameters: ['orgSlug'],
    success: {
      status: '200',
      description: 'Your choices; until you change them, all on except email.',
      schema: notificationPreferencesResponseSchema,
    },
    errors: ['Unauthenticated', 'NotFound'],
  },
  {
    method: 'patch',
    path: '/v1/orgs/{orgSlug}/notification-preferences',
    operationId: 'updateNotificationPreferences',
    summary: 'Choose which notifications you want',
    description:
      'Send only what changes. It applies to notifications sent from now on; what is already in your inbox stays.',
    tag: 'Notifications',
    pathParameters: ['orgSlug'],
    requestBody: updateNotificationPreferencesBodySchema,
    success: {
      status: '200',
      description: 'All your choices.',
      schema: notificationPreferencesResponseSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
  },
  {
    method: 'get',
    path: '/v1/orgs/{orgSlug}/activity',
    operationId: 'listActivity',
    summary: 'List the activity of an organization',
    description:
      'Newest first. Every member of the organization may read it. Filter by `subjectType` and `subjectId` to see the history of one record.',
    tag: 'Activity',
    pathParameters: ['orgSlug'],
    query: activityQuerySchema,
    success: {
      status: '200',
      description: 'One page of activity events.',
      schema: activityPageSchema,
    },
    errors: ['ValidationFailed', 'Unauthenticated', 'NotFound'],
  },
];

const pathParameters: Record<string, JsonObject> = {
  orgSlug: {
    name: 'orgSlug',
    in: 'path',
    required: true,
    description:
      "The organization's slug. The caller must be a member, or the answer is `404`.",
    schema: tidy(z.toJSONSchema(organizationSlugSchema, jsonSchemaOptions)),
  },
  notificationId: {
    name: 'notificationId',
    in: 'path',
    required: true,
    description: 'The `id` of one of your notifications.',
    schema: { type: 'string', format: 'uuid' },
  },
  initiativeId: {
    name: 'initiativeId',
    in: 'path',
    required: true,
    description:
      "The initiative's id. One that does not exist in this organization, or is not an id at all, is a `404`.",
    schema: tidy(z.toJSONSchema(z.uuid(), jsonSchemaOptions)),
  },
  checkpointId: {
    name: 'checkpointId',
    in: 'path',
    required: true,
    description:
      "The checkpoint's id. One that does not exist in this organization, or is not an id at all, is a `404`.",
    schema: tidy(z.toJSONSchema(z.uuid(), jsonSchemaOptions)),
  },
  dependencyId: {
    name: 'dependencyId',
    in: 'path',
    required: true,
    description:
      "The dependency's id. One that does not exist in this organization, or is not an id at all, is a `404`.",
    schema: tidy(z.toJSONSchema(z.uuid(), jsonSchemaOptions)),
  },
  attachmentId: {
    name: 'attachmentId',
    in: 'path',
    required: true,
    description:
      "The file's id. One that does not exist in this organization, or is not an id at all, is a `404`.",
    schema: tidy(z.toJSONSchema(z.uuid(), jsonSchemaOptions)),
  },
  checkId: {
    name: 'checkId',
    in: 'path',
    required: true,
    description:
      "The readiness check's id. One that does not exist in this organization, or is not an id at all, is a `404`.",
    schema: tidy(z.toJSONSchema(z.uuid(), jsonSchemaOptions)),
  },
  decisionId: {
    name: 'decisionId',
    in: 'path',
    required: true,
    description:
      "The decision's id. One that does not exist in this organization, or is not an id at all, is a `404`.",
    schema: tidy(z.toJSONSchema(z.uuid(), jsonSchemaOptions)),
  },
  userId: {
    name: 'userId',
    in: 'path',
    required: true,
    description:
      "The member's user id. One with no active membership here, or that is not an id at all, is a `404`.",
    schema: tidy(z.toJSONSchema(z.uuid(), jsonSchemaOptions)),
  },
  invitationId: {
    name: 'invitationId',
    in: 'path',
    required: true,
    description:
      "The invitation's id. One that does not wait in this organization, or is not an id at all, is a `404`.",
    schema: tidy(z.toJSONSchema(z.uuid(), jsonSchemaOptions)),
  },
  workstreamId: {
    name: 'workstreamId',
    in: 'path',
    required: true,
    description:
      "The workstream's id. One that does not exist in this initiative, or is not an id at all, is a `404`.",
    schema: tidy(z.toJSONSchema(z.uuid(), jsonSchemaOptions)),
  },
};

/** A query string as separate parameters, built from its schema (by default `?limit=&cursor=`). */
function pageParameters(query: z.ZodObject = pageQuerySchema): JsonObject[] {
  const { properties = {}, required = [] } = tidy(
    z.toJSONSchema(query, jsonSchemaOptions),
  ) as { properties?: Record<string, JsonObject>; required?: string[] };

  return Object.entries(properties).map(([name, schema]) => {
    const { description, ...rest } = schema;

    return {
      name,
      in: 'query',
      required: required.includes(name),
      description,
      schema: rest,
    };
  });
}

function buildOperation(spec: OperationSpec): JsonObject {
  const responses: Record<string, JsonObject> = {
    [spec.success.status]: {
      description: spec.success.description,
      headers: { 'x-request-id': requestIdHeader },
      ...(spec.success.schema
        ? { content: jsonContent(schemaRef(spec.success.schema)) }
        : 'mediaType' in spec.success
          ? {
              content: {
                [spec.success.mediaType]: { schema: { type: 'string' } },
              },
            }
          : {}),
    },
  };
  const errorStatuses = [...spec.errors, 'InternalError' as const]
    .map((name) => ({
      name,
      status: String(
        {
          ValidationFailed: 400,
          Unauthenticated: 401,
          Forbidden: 403,
          NotFound: 404,
          SlugTaken: 409,
          InvalidStatusChange: 409,
          ChangedElsewhere: 409,
          AttachmentLimitReached: 409,
          AlreadyMemberOrWaiting: 409,
          LastOwner: 409,
          InvitationLimitReached: 429,
          EmailNotSent: 503,
          InvitationInvalid: 404,
          InvitationForOtherAddress: 403,
          PayloadTooLarge: 413,
          UnsupportedMediaType: 415,
          InternalError: 500,
        }[name],
      ),
    }))
    .sort((a, b) => a.status.localeCompare(b.status));

  for (const { name, status } of errorStatuses) {
    responses[status] = { $ref: `#/components/responses/${name}` };
  }

  return {
    operationId: spec.operationId,
    summary: spec.summary,
    ...(spec.description ? { description: spec.description } : {}),
    tags: [spec.tag],
    parameters: [
      { $ref: '#/components/parameters/RequestId' },
      ...(spec.pathParameters ?? []).map((name) => ({
        $ref: `#/components/parameters/${name[0]!.toUpperCase()}${name.slice(1)}`,
      })),
      ...(spec.query
        ? pageParameters(spec.query)
        : spec.paginated
          ? pageParameters()
          : []),
    ],
    ...(spec.requestBody
      ? {
          requestBody: {
            required: true,
            content: jsonContent(schemaRef(spec.requestBody)),
          },
        }
      : {}),
    responses,
  };
}

export function buildOpenApiDocument(): OpenApiDocument {
  const paths: Record<string, Partial<Record<HttpMethod, JsonObject>>> = {};

  for (const spec of operations) {
    paths[spec.path] = {
      ...paths[spec.path],
      [spec.method]: buildOperation(spec),
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Relaygrid API',
      version: openApiDocumentVersion,
      description: [
        'Delivery-operations platform for teams that depend on each other.',
        '',
        '**Tenancy.** Everything inside an organization lives under `/v1/orgs/{orgSlug}`. A caller who is not a member of that organization gets `404`, the same as for one that does not exist.',
        '',
        '**Errors.** Every error body is `{ "error": { "code", "message", "correlationId", "fields"? } }`. Branch on `code`, never on `message`. The same correlation id is in the `x-request-id` response header; send your own `x-request-id` to choose it.',
        '',
        '**Lists.** List endpoints take `limit` and `cursor` and answer `{ "items", "nextCursor" }`. Pass `nextCursor` back as `cursor` until it is `null`, and treat cursors as opaque.',
        '',
        'Sign-in, sign-out, and session endpoints live under `/api/auth` and are described by Better Auth, not by this document.',
      ].join('\n'),
    },
    servers: [
      { url: 'http://localhost:4000', description: 'Local development' },
    ],
    tags: [
      { name: 'Account', description: 'The signed-in user.' },
      {
        name: 'Organizations',
        description: 'Organizations and their members.',
      },
      {
        name: 'Initiatives',
        description: 'Delivery initiatives of an organization.',
      },
      {
        name: 'Workstreams',
        description: 'Streams of work inside an initiative.',
      },
      {
        name: 'Checkpoints',
        description: 'Delivery commitments inside a workstream.',
      },
      {
        name: 'Dependencies',
        description: 'Which checkpoint blocks which.',
      },
      {
        name: 'Next actions',
        description: 'What the signed-in member should look at next.',
      },
      {
        name: 'Readiness checks',
        description: 'What must be verified before a checkpoint is ready.',
      },
      {
        name: 'Decisions',
        description: 'Questions an initiative has to settle.',
      },
      {
        name: 'Readiness',
        description:
          'Summaries derived from checks, dependencies, decisions, and due dates.',
      },
      {
        name: 'Notifications',
        description: 'What the signed-in member was told, and wants to be.',
      },
      {
        name: 'Attachments',
        description:
          'Files on checkpoints. The bytes go between the client and object storage through short-lived signed addresses, never through this API.',
      },
      {
        name: 'Activity',
        description: 'The append-only record of what members did.',
      },
    ],
    security: [{ sessionCookie: [] }],
    paths,
    components: {
      schemas: componentSchemas(),
      parameters: {
        RequestId: {
          name: 'x-request-id',
          in: 'header',
          required: false,
          description:
            'Your own correlation id, a UUID. It is echoed in the response and in every log line for the request. Generated when absent, or when not a UUID.',
          schema: { type: 'string', format: 'uuid' },
        },
        ...Object.fromEntries(
          Object.entries(pathParameters).map(([name, parameter]) => [
            `${name[0]!.toUpperCase()}${name.slice(1)}`,
            parameter,
          ]),
        ),
      },
      headers: {
        RequestId: {
          description: 'The correlation id of the request.',
          schema: { type: 'string' },
        },
      },
      responses: errorResponses,
      securitySchemes: {
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'better-auth.session_token',
          description:
            'The session cookie set when signing in with a magic link. Over HTTPS its name has the prefix `__Secure-`.',
        },
      },
    },
  };
}

/** The document as committed: two-space JSON with a final newline. */
export function renderOpenApiDocument(
  document: OpenApiDocument = buildOpenApiDocument(),
): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * The routes a document describes, as `GET /v1/orgs/:orgSlug` (Fastify's path
 * style), sorted. Tests compare this with the routes the API registers.
 */
export function listDocumentedRoutes(
  document: OpenApiDocument = buildOpenApiDocument(),
): string[] {
  return Object.entries(document.paths)
    .flatMap(([path, methods]) =>
      Object.keys(methods).map(
        (method) =>
          `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`,
      ),
    )
    .sort();
}
