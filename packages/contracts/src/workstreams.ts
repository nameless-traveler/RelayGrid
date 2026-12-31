import { z } from 'zod';

import { expectedDescription, hasChanges } from './concurrent-edit.js';

import {
  initiativeNameSchema,
  maxInitiativeNameLength,
} from './initiatives.js';
import { pageSchema } from './pagination.js';

/** The database check on `workstreams.name` is the one on `initiatives.name`. */
export const maxWorkstreamNameLength = maxInitiativeNameLength;

/** One line of text, like an initiative's name: trimmed, not blank, no control characters. */
export const workstreamNameSchema = initiativeNameSchema;

/**
 * `POST /v1/orgs/{orgSlug}/initiatives/{initiativeId}/workstreams`. The id,
 * the initiative, and the organization are never sent: the server generates
 * the first and the URL names the others, so an unknown key (an `id`, say) is
 * refused instead of ignored.
 */
export const createWorkstreamBodySchema = z
  .strictObject({
    name: workstreamNameSchema.describe('Shown in lists and headings.'),
    ownerUserId: z
      .uuid()
      .nullable()
      .optional()
      .describe(
        'The `userId` of an active member of the organization who owns the workstream.',
      ),
  })
  .meta({ id: 'CreateWorkstreamRequest' });

/**
 * `PATCH .../workstreams/{workstreamId}`: only the fields to change. A field
 * left out stays; `null` clears the owner. The initiative never changes, so it
 * is not accepted here.
 */
export const updateWorkstreamBodySchema = z
  .strictObject({
    name: workstreamNameSchema.optional(),
    ownerUserId: z
      .uuid()
      .nullable()
      .optional()
      .describe(
        'The `userId` of an active member of the organization, or null for no owner.',
      ),
    expected: z
      .strictObject({
        name: z.string().optional(),
        ownerUserId: z.uuid().nullable().optional(),
      })
      .optional()
      .describe(expectedDescription),
  })
  .refine(hasChanges, {
    message: 'Send at least one field to change.',
    // A body with only an unknown key has its own issue; do not add a second.
    when: (payload) => payload.issues.length === 0,
  })
  .meta({ id: 'UpdateWorkstreamRequest' });

/** A workstream as seen by a member of its organization. */
export const workstreamSchema = z
  .object({
    id: z.uuid(),
    initiativeId: z.uuid(),
    name: z.string(),
    ownerUserId: z
      .uuid()
      .nullable()
      .describe(
        'The `userId` of the owner, or null when nobody owns it yet. Owners and operators see every owner; anyone else sees it only on a workstream they own, and null on the rest.',
      ),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Workstream' });

/** `GET` and `PATCH` of one workstream, and `POST` of a new one. */
export const workstreamResponseSchema = z
  .object({ workstream: workstreamSchema })
  .meta({ id: 'WorkstreamResponse' });

/** `GET /v1/orgs/{orgSlug}/initiatives/{initiativeId}/workstreams`: ordered by name, then id. */
export const workstreamPageSchema = pageSchema(workstreamSchema).meta({
  id: 'WorkstreamPage',
});

export type CreateWorkstreamBody = z.infer<typeof createWorkstreamBodySchema>;
export type UpdateWorkstreamBody = z.infer<typeof updateWorkstreamBodySchema>;
export type WorkstreamResponse = z.infer<typeof workstreamResponseSchema>;
