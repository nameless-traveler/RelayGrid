import { z } from 'zod';

/** One invalid field of a request, for forms to show next to the input. */
export const fieldIssueSchema = z
  .object({
    path: z
      .string()
      .describe(
        'Dotted path into the request body or query, or `$` for the whole value.',
      ),
    code: z
      .string()
      .describe(
        'A stable, machine-readable reason such as `too_small` or `invalid_format`.',
      ),
  })
  .meta({ id: 'FieldIssue' });

/** The body of every error response from `/v1` routes (ADR 0007). */
export const errorBodySchema = z
  .object({
    error: z.object({
      code: z
        .string()
        .describe(
          'Stable and machine-readable; clients branch on this, never on `message`.',
        ),
      message: z
        .string()
        .describe(
          "For people. Safe to show; never contains another tenant's data.",
        ),
      correlationId: z
        .string()
        .describe("The request's correlation id, also sent as `x-request-id`."),
      fields: z
        .array(fieldIssueSchema)
        .optional()
        .describe(
          'Present for `validation_failed`: which fields are invalid and why.',
        ),
    }),
  })
  .meta({ id: 'ErrorBody' });

export type FieldIssue = z.infer<typeof fieldIssueSchema>;
export type ErrorBody = z.infer<typeof errorBodySchema>;
