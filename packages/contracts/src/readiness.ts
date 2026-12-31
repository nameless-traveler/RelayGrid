import { z } from 'zod';

import { checkpointTitleSchema } from './checkpoints.js';
import { expectedDescription, hasChanges } from './concurrent-edit.js';
import { calendarDateSchema } from './initiatives.js';
import { pageSchema } from './pagination.js';

/** The values of the database check on `readiness_checks.outcome`; a test compares them. */
export const readinessOutcomes = ['pending', 'passed', 'failed'] as const;

export const readinessOutcomeSchema = z
  .enum(readinessOutcomes)
  .meta({ id: 'ReadinessOutcome' });

/** Each is its own `POST .../readiness-checks/{checkId}/{command}`. */
export const readinessCheckCommands = ['pass', 'fail', 'reset'] as const;

export type ReadinessCheckCommand = (typeof readinessCheckCommands)[number];

export const maxTestedVersionLength = 120;
export const maxTestedNoteLength = 500;

/** One line of text, as a title is: trimmed, not blank, no control characters. */
const lineSchema = (length: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(length)
    .refine((text) => !/\p{Cc}/u.test(text), {
      message: 'One line without control characters.',
    });

/**
 * The body of `pass` and `fail`: what the result was recorded against. It
 * replaces the earlier evidence, so a note left out is cleared.
 */
export const readinessResultBodySchema = z
  .strictObject({
    testedVersion: lineSchema(maxTestedVersionLength).describe(
      'The version, build, or commit that was tested, as typed.',
    ),
    testedNote: lineSchema(maxTestedNoteLength)
      .optional()
      .describe(
        'What was tested, and how far development had got at that time.',
      ),
  })
  .meta({ id: 'RecordReadinessResultRequest' });

/** What a review did: the outcome it set, or `reset` back to pending. */
export const readinessReviewActions = ['passed', 'failed', 'reset'] as const;

export const readinessReviewSchema = z
  .object({
    id: z.uuid(),
    action: z.enum(readinessReviewActions),
    title: z
      .string()
      .nullable()
      .describe(
        "The check's title when the result was recorded; null for a `reset`, and for a result recorded before titles were kept.",
      ),
    testedVersion: z.string().nullable(),
    testedNote: z.string().nullable(),
    reviewer: z
      .object({
        userId: z.uuid(),
        name: z
          .string()
          .describe("The account's current name, or its email if it has none."),
      })
      .nullable()
      .describe(
        'Who reviewed. Owners and operators see every reviewer; anyone else sees it only when it is themselves, and null otherwise.',
      ),
    createdAt: z.iso.datetime().describe('When the database recorded it.'),
  })
  .meta({ id: 'ReadinessReview' });

/** `GET .../readiness-checks/{checkId}/reviews`, newest first. */
export const readinessReviewPageSchema = pageSchema(readinessReviewSchema).meta(
  { id: 'ReadinessReviewPage' },
);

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
    expected: z
      .strictObject({
        title: z.string().optional(),
        ownerUserId: z.uuid().nullable().optional(),
      })
      .optional()
      .describe(expectedDescription),
  })
  .refine(hasChanges, atLeastOneField)
  .meta({ id: 'UpdateReadinessCheckRequest' });

export const readinessCheckSchema = z
  .object({
    id: z.uuid(),
    checkpointId: z.uuid(),
    title: z.string(),
    outcome: readinessOutcomeSchema,
    testedVersion: z
      .string()
      .nullable()
      .describe(
        'What the latest pass or fail was recorded against, or null. `reset` keeps it.',
      ),
    testedNote: z.string().nullable(),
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
    expected: z
      .strictObject({
        title: z.string().optional(),
        ownerUserId: z.uuid().nullable().optional(),
        dueDate: z.iso.date().nullable().optional(),
      })
      .optional()
      .describe(expectedDescription),
  })
  .refine(hasChanges, atLeastOneField)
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

/**
 * The values of the readiness rules in `packages/domain`; a test compares
 * them. `closed` is a completed or cancelled record.
 */
export const readinessLevels = [
  'closed',
  'blocked',
  'at_risk',
  'on_track',
] as const;

export const reasonCodes = [
  'check_failed',
  'blocker_unfinished',
  'blocker_cancelled',
  'initiative_overdue',
  'checkpoint_overdue',
  'decision_overdue',
  'check_pending',
] as const;

/** A summary lists at most this many reasons and says how many more exist. */
export const maxReasons = 100;

export const readinessLevelSchema = z
  .enum(readinessLevels)
  .meta({ id: 'ReadinessLevel' });

export const readinessReasonSchema = z
  .object({
    code: z
      .enum(reasonCodes)
      .describe(
        '`check_failed` and `blocker_unfinished` block. `blocker_cancelled`, `initiative_overdue`, `checkpoint_overdue`, `decision_overdue` (an open decision), and `check_pending` (still pending within 7 days of the due date, or after it) put at risk.',
      ),
    level: z.enum(['blocked', 'at_risk']),
    record: z
      .object({
        type: z.enum([
          'readiness_check',
          'checkpoint',
          'decision',
          'initiative',
        ]),
        id: z.uuid(),
        title: z.string(),
      })
      .describe('The record that causes the reason.'),
    checkpoint: z
      .object({
        id: z.uuid(),
        title: z.string(),
        workstreamId: z.uuid(),
      })
      .nullable()
      .describe(
        "The checkpoint held back; null for an initiative's own reasons.",
      ),
  })
  .meta({ id: 'ReadinessReason' });

const summaryFields = {
  asOf: z.iso
    .date()
    .describe('The day, in UTC, that due dates were compared with.'),
  level: readinessLevelSchema,
  reasons: z
    .array(readinessReasonSchema)
    .max(maxReasons)
    .describe('Blocking reasons first.'),
  moreReasons: z
    .int()
    .nonnegative()
    .describe('How many further reasons are not listed.'),
};

const count = z.int().nonnegative();

export const checkpointReadinessResponseSchema = z
  .object({
    readiness: z.object({
      ...summaryFields,
      checks: z.object({ passed: count, failed: count, pending: count }),
    }),
  })
  .meta({ id: 'CheckpointReadinessResponse' });

export const initiativeReadinessResponseSchema = z
  .object({
    readiness: z.object({
      ...summaryFields,
      checkpoints: z
        .object({
          closed: count,
          blocked: count,
          at_risk: count,
          on_track: count,
        })
        .describe('How many checkpoints are at each level.'),
    }),
  })
  .meta({ id: 'InitiativeReadinessResponse' });
