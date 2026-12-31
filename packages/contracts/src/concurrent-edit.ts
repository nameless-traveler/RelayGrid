import { z } from 'zod';

/** For the `expected` values of an update. */
export const expectedDescription =
  'What each value was when you read it. A change to a field that someone else has changed since is refused (`changed_elsewhere`), and nothing is written. Leave it out to write whatever is there.';

/** Whether an update names anything to change: `expected` alone does not. */
export const hasChanges = (body: object): boolean =>
  Object.keys(body).some((key) => key !== 'expected');

/** The query string of a delete that can be refused. */
export const deleteRecordQuerySchema = z.strictObject({
  unchangedSince: z.iso
    .datetime()
    .optional()
    .describe(
      'The `updatedAt` you first saw. The delete is refused (`changed_elsewhere`) when someone else has changed the record since.',
    ),
});
