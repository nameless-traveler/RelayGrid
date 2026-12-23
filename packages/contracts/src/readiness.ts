import { z } from 'zod';

import { checkpointTitleSchema } from './checkpoints.js';
import { calendarDateSchema } from './initiatives.js';
import { pageSchema } from './pagination.js';

/** The values of the database check on `readiness_checks.outcome`; a test compares them. */
export const readinessOutcomes = ['pending', 'passed', 'failed'] as const;

export const readinessOutcomeSchema = z
  .enum(readinessOutcomes)
  .meta({ id: 'ReadinessOutcome' });

/** Each is its own `POST .../readiness-checks/{checkId}/{command}` with no body. */
export const readinessCheckCommands = ['pass', 'fail', 'reset'] as const;

export type ReadinessCheckCommand = (typeof readinessCheckCommands)[number];

/** The values of the database check on `decision_records.state`; a test compares them. */
export const decisionStates = ['open', 'decided', 'cancelled'] as const;

export const decisionStateSchema = z
  .enum(decisionStates)
  .meta({ id: 'DecisionState' });

/** Each is its own `POST .../decisions/{decisionId}/{command}` with no body. */
export const decisionCommands = ['decide', 'cancel', 'reopen'] as const;

export type DecisionCommand = (typeof decisionCommands)[number];

const ownerUserIdSchema = z
  .uuid()
  .nullable()
  .describe('The `userId` of an active member of the organization, or null.');

const shownOwnerSchema = z
  .uuid()
  .nullable()
  .describe(
    "The owner's `userId`. Owners and operators see every owner; anyone else sees it only when it is themselves, and null otherwise.",
  );

const sent = (body: object) => Object.keys(body).length > 0;
const atLeastOneField = {
  message: 'Send at least one field to change.',
  // A body with only an unknown key has its own issue; do not add a second.
  when: (payload: { issues: readonly unknown[] }) =>
    payload.issues.length === 0,
};

/** `POST /v1/orgs/{orgSlug}/checkpoints/{checkpointId}/readiness-checks`. */
export const createReadinessCheckBodySchema = z
  .strictObject({
    title: checkpointTitleSchema.describe('What must be verified.'),
    ownerUserId: ownerUserIdSchema.optional(),
  })
  .meta({ id: 'CreateReadinessCheckRequest' });

/** Only the fields to change; the outcome changes by command. */
export const updateReadinessCheckBodySchema = z
  .strictObject({
    title: checkpointTitleSchema.optional(),
    ownerUserId: ownerUserIdSchema.optional(),
  })
  .refine(sent, atLeastOneField)
  .meta({ id: 'UpdateReadinessCheckRequest' });

export const readinessCheckSchema = z
  .object({
    id: z.uuid(),
    checkpointId: z.uuid(),
    title: z.string(),
    outcome: readinessOutcomeSchema,
    ownerUserId: shownOwnerSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ReadinessCheck' });

export const readinessCheckResponseSchema = z
  .object({ readinessCheck: readinessCheckSchema })
  .meta({ id: 'ReadinessCheckResponse' });

/** Ordered by title, then id. */
export const readinessCheckPageSchema = pageSchema(readinessCheckSchema).meta({
  id: 'ReadinessCheckPage',
});

/** `POST /v1/orgs/{orgSlug}/initiatives/{initiativeId}/decisions`. */
export const createDecisionBodySchema = z
  .strictObject({
    title: checkpointTitleSchema.describe('The question to settle.'),
    ownerUserId: ownerUserIdSchema.optional(),
    dueDate: calendarDateSchema.nullable().optional(),
  })
  .meta({ id: 'CreateDecisionRequest' });

/** Only the fields to change; the state changes by command. */
export const updateDecisionBodySchema = z
  .strictObject({
    title: checkpointTitleSchema.optional(),
    ownerUserId: ownerUserIdSchema.optional(),
    dueDate: calendarDateSchema.nullable().optional(),
  })
  .refine(sent, atLeastOneField)
  .meta({ id: 'UpdateDecisionRequest' });

export const decisionSchema = z
  .object({
    id: z.uuid(),
    initiativeId: z.uuid(),
    title: z.string(),
    state: decisionStateSchema,
    ownerUserId: shownOwnerSchema,
    dueDate: z.iso.date().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Decision' });

export const decisionResponseSchema = z
  .object({ decision: decisionSchema })
  .meta({ id: 'DecisionResponse' });

/** Ordered by due date (none last), then title, then id. */
export const decisionPageSchema = pageSchema(decisionSchema).meta({
  id: 'DecisionPage',
});
