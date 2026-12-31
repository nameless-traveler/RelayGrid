import { z } from 'zod';

import { expectedDescription, hasChanges } from './concurrent-edit.js';

import {
  calendarDateSchema,
  initiativeNameSchema,
  maxInitiativeNameLength,
} from './initiatives.js';
import { pageSchema } from './pagination.js';

/** The values of the database check on `checkpoints.status`; a test compares them. */
export const checkpointStatuses = [
  'not_started',
  'in_progress',
  'completed',
  'cancelled',
] as const;

export const checkpointStatusSchema = z
  .enum(checkpointStatuses)
  .meta({ id: 'CheckpointStatus' });

/**
 * The commands that change the status of a checkpoint. Each is its own
 * `POST .../checkpoints/{checkpointId}/{command}` and takes no body, because
 * the change carries meaning (finishing, abandoning, taking back) and is
 * recorded as its own event; `PATCH` never changes the status.
 */
export const checkpointCommands = [
  'start',
  'complete',
  'reopen',
  'cancel',
] as const;

export type CheckpointCommand = (typeof checkpointCommands)[number];

/** The database check on `checkpoints.title` is the one on `initiatives.name`. */
export const maxCheckpointTitleLength = maxInitiativeNameLength;

/** One line of text, like an initiative's name: trimmed, not blank, no control characters. */
export const checkpointTitleSchema = initiativeNameSchema;

/** Keeps one request, and the events it writes, a sensible size. */
export const maxCheckpointAssignees = 25;

const assigneeUserIdsSchema = z
  .array(z.uuid())
  .max(maxCheckpointAssignees)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: 'A member can be named only once.',
  })
  .describe(
    `The \`userId\`s of the active members of the organization who are responsible for the checkpoint, at most ${maxCheckpointAssignees}, each once. The whole list is the new set.`,
  );

/**
 * `POST /v1/orgs/{orgSlug}/initiatives/{initiativeId}/workstreams/{workstreamId}/checkpoints`.
 * The id, the workstream, and the organization are never sent: the server
 * generates the first and the URL names the others, so an unknown key (an
 * `id`, say, or a `status`) is refused instead of ignored. A new checkpoint is
 * `not_started`.
 */
export const createCheckpointBodySchema = z
  .strictObject({
    title: checkpointTitleSchema.describe('Shown in lists and headings.'),
    dueDate: calendarDateSchema.nullable().optional(),
    assigneeUserIds: assigneeUserIdsSchema.optional(),
  })
  .meta({ id: 'CreateCheckpointRequest' });

/**
 * `PATCH /v1/orgs/{orgSlug}/checkpoints/{checkpointId}`: only the fields to
 * change. A field left out stays; `null` clears the due date; a list replaces
 * the assignees (an empty one clears them). The status never changes here, and
 * neither does the workstream.
 */
export const updateCheckpointBodySchema = z
  .strictObject({
    title: checkpointTitleSchema.optional(),
    dueDate: calendarDateSchema.nullable().optional(),
    assigneeUserIds: assigneeUserIdsSchema.optional(),
    expected: z
      .strictObject({
        title: z.string().optional(),
        dueDate: z.iso.date().nullable().optional(),
        assigneeUserIds: z
          .array(z.uuid())
          .max(maxCheckpointAssignees)
          .optional(),
      })
      .optional()
      .describe(expectedDescription),
  })
  .refine(hasChanges, {
    message: 'Send at least one field to change.',
    // A body with only an unknown key has its own issue; do not add a second.
    when: (payload) => payload.issues.length === 0,
  })
  .meta({ id: 'UpdateCheckpointRequest' });

/** A checkpoint as seen by a member of its organization. */
export const checkpointSchema = z
  .object({
    id: z.uuid(),
    workstreamId: z.uuid(),
    initiativeId: z
      .uuid()
      .describe('The initiative that holds the checkpoint workstream.'),
    title: z.string(),
    status: checkpointStatusSchema,
    dueDate: z.iso.date().nullable(),
    completedAt: z.iso
      .datetime()
      .nullable()
      .describe('Set exactly when the status is `completed`.'),
    assigneeUserIds: z
      .array(z.uuid())
      .describe(
        'The `userId`s of the assignees. Owners and operators see every assignee; anyone else sees only themselves, when they are one, and nobody else.',
      ),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Checkpoint' });

/** `GET` and `PATCH` of one checkpoint, `POST` of a new one, and each command. */
export const checkpointResponseSchema = z
  .object({ checkpoint: checkpointSchema })
  .meta({ id: 'CheckpointResponse' });

/**
 * `GET .../workstreams/{workstreamId}/checkpoints`: ordered by due date
 * (checkpoints with no due date last), then title, then id.
 */
export const checkpointPageSchema = pageSchema(checkpointSchema).meta({
  id: 'CheckpointPage',
});

export type CreateCheckpointBody = z.infer<typeof createCheckpointBodySchema>;
export type UpdateCheckpointBody = z.infer<typeof updateCheckpointBodySchema>;
export type CheckpointResponse = z.infer<typeof checkpointResponseSchema>;
