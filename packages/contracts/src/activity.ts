import { z } from 'zod';

import { pageQuerySchema, pageSchema } from './pagination.js';

/**
 * What a subject type looks like: lowercase words and underscores, at most 50
 * characters. The database has the same check; an integration test keeps the
 * two in step.
 */
export const activitySubjectTypePattern = /^[a-z][a-z0-9_]*$/;
export const maxActivitySubjectTypeLength = 50;

/** The filters of the activity feed. Each one is optional, and they combine. */
export const activityFilterQuerySchema = z.object({
  subjectType: z
    .string()
    .max(maxActivitySubjectTypeLength)
    .regex(activitySubjectTypePattern)
    .optional()
    .describe('Only events about this kind of record, such as `initiative`.'),
  subjectId: z
    .uuid()
    .optional()
    .describe(
      'Only events about the record with this id. An id that belongs to another organization, or to nothing, simply matches no events.',
    ),
});

/** `?limit=&cursor=&subjectType=&subjectId=`. */
export const activityQuerySchema = pageQuerySchema.extend(
  activityFilterQuerySchema.shape,
);

export const activityEventSchema = z
  .object({
    id: z.uuid(),
    type: z.string().describe('What happened, such as `initiative.created`.'),
    subjectType: z.string(),
    subjectId: z.uuid(),
    subjectName: z
      .string()
      .nullable()
      .describe(
        'What the subject is called today: a name, title, or file name, or the member. `null` when it is gone or has no name.',
      ),
    actorUserId: z
      .uuid()
      .describe(
        'The `userId` of the member who acted. It stays after that member is removed.',
      ),
    payload: z
      .record(z.string(), z.unknown())
      .describe(
        'Details by event type. `initiative.updated` has `{ changes: { <field>: { from, to } } }`.',
      ),
    createdAt: z.iso.datetime().describe('When the database recorded it.'),
  })
  .meta({ id: 'ActivityEvent' });

/** `GET /v1/orgs/:orgSlug/activity`, newest first. */
export const activityPageSchema = pageSchema(activityEventSchema).meta({
  id: 'ActivityPage',
});

export type ActivityEventResponse = z.infer<typeof activityEventSchema>;
export type ActivityPageResponse = z.infer<typeof activityPageSchema>;
