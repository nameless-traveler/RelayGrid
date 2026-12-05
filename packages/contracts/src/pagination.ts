import { z } from 'zod';

/** Cursor (keyset) pagination as decided in ADR 0007. */
export const defaultPageSize = 25;
export const maxPageSize = 100;
export const maxCursorLength = 512;

/** The query string of every list endpoint: `?limit=&cursor=`. */
export const pageQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(maxPageSize)
    .default(defaultPageSize)
    .describe(`How many items to return, at most ${maxPageSize}.`),
  cursor: z
    .string()
    .min(1)
    .max(maxCursorLength)
    .optional()
    .describe('The `nextCursor` of the previous page. Treat it as opaque.'),
});

/** The response of a list endpoint: one page of `item`s. */
export function pageSchema<Item extends z.ZodType>(item: Item) {
  return z.object({
    items: z.array(item),
    nextCursor: z
      .string()
      .nullable()
      .describe(
        'Pass it back as `cursor` for the next page; null on the last page.',
      ),
  });
}

export type PageQuery = z.infer<typeof pageQuerySchema>;
