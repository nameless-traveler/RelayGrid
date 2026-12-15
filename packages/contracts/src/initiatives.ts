import { z } from 'zod';

import { pageSchema } from './pagination.js';

/** The values of the database check on `initiatives.status`; a test compares them. */
export const initiativeStatuses = [
  'planned',
  'active',
  'on_hold',
  'completed',
  'cancelled',
] as const;

export const initiativeStatusSchema = z
  .enum(initiativeStatuses)
  .meta({ id: 'InitiativeStatus' });

export const maxInitiativeNameLength = 120;

/**
 * One line of text: trimmed, not blank, no control characters (PostgreSQL
 * cannot store a NUL, and a newline has no place in a title). The database
 * check counts characters and zod counts UTF-16 units, so a character outside
 * the basic plane counts double here; the API is the stricter of the two.
 */
export const initiativeNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(maxInitiativeNameLength)
  .refine((name) => !/\p{Cc}/u.test(name), {
    message: 'A name is one line without control characters.',
  });

/**
 * The database accepts `infinity` and years far in the future, so the API
 * keeps dates to a range that means something for delivery planning.
 */
export const earliestInitiativeDate = '2000-01-01';
export const latestInitiativeDate = '2100-12-31';

/** A real calendar date as `YYYY-MM-DD`, between the two bounds above. */
export const calendarDateSchema = z.iso
  .date()
  .refine(
    (date) => date >= earliestInitiativeDate && date <= latestInitiativeDate,
    {
      message: `A date between ${earliestInitiativeDate} and ${latestInitiativeDate}.`,
      // A malformed date already has its own issue; do not add a second one.
      when: (payload) => payload.issues.length === 0,
    },
  )
  .describe(
    `A calendar date, \`YYYY-MM-DD\`, from ${earliestInitiativeDate} to ${latestInitiativeDate}.`,
  );

/**
 * `POST /v1/orgs/{orgSlug}/initiatives`. The id and the organization are never
 * sent: the server generates the first and the URL names the second, so an
 * unknown key (an `id`, say) is refused instead of ignored.
 */
export const createInitiativeBodySchema = z
  .strictObject({
    name: initiativeNameSchema.describe('Shown in lists and headings.'),
    status: initiativeStatusSchema
      .optional()
      .describe('Defaults to `planned`.'),
    startDate: calendarDateSchema.nullable().optional(),
    dueDate: calendarDateSchema
      .nullable()
      .optional()
      .describe('Not before `startDate` when both are set.'),
    ownerUserId: z
      .uuid()
      .nullable()
      .optional()
      .describe(
        'The `userId` of an active member of the organization who owns the initiative.',
      ),
  })
  .meta({ id: 'CreateInitiativeRequest' });

/** An initiative as seen by a member of its organization. */
export const initiativeSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    status: initiativeStatusSchema,
    startDate: z.iso.date().nullable(),
    dueDate: z.iso.date().nullable(),
    ownerUserId: z
      .uuid()
      .nullable()
      .describe('The `userId` of the owner, or null when nobody owns it yet.'),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Initiative' });

/** `POST /v1/orgs/{orgSlug}/initiatives`. */
export const initiativeResponseSchema = z
  .object({ initiative: initiativeSchema })
  .meta({ id: 'InitiativeResponse' });

/** `GET /v1/orgs/{orgSlug}/initiatives`: ordered by name, then id. */
export const initiativePageSchema = pageSchema(initiativeSchema).meta({
  id: 'InitiativePage',
});

export type CreateInitiativeBody = z.infer<typeof createInitiativeBodySchema>;
export type InitiativeResponse = z.infer<typeof initiativeResponseSchema>;
