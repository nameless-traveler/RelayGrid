import { z } from 'zod';

import { checkpointStatusSchema } from './checkpoints.js';
import { initiativeStatusSchema } from './initiatives.js';
import { readinessLevelSchema } from './readiness.js';

/** A map holds at most this many checkpoints and says how many more exist. */
export const maxMapCheckpoints = 500;
/** And at most this many blockers of each, likewise. */
export const maxMapBlockers = 50;

const count = z.int().nonnegative();

export const deliveryMapBlockerSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    status: checkpointStatusSchema,
    workstreamId: z.uuid(),
    initiativeId: z
      .uuid()
      .describe('May differ from the map: a dependency can cross initiatives.'),
  })
  .meta({ id: 'DeliveryMapBlocker' });

export const deliveryMapCheckpointSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    workstreamId: z.uuid(),
    status: checkpointStatusSchema,
    dueDate: z.iso.date().nullable(),
    completedAt: z.iso.datetime().nullable(),
    level: readinessLevelSchema,
    checks: z.object({ passed: count, failed: count, pending: count }),
    assigneeUserIds: z
      .array(z.uuid())
      .describe(
        'Owners and operators see every assignee; anyone else sees only themselves, when they are one, and nobody else.',
      ),
    blockers: z
      .array(deliveryMapBlockerSchema)
      .max(maxMapBlockers)
      .describe(
        'The checkpoints this one depends on: the dependency edges into it. Unfinished ones first.',
      ),
    moreBlockers: count,
  })
  .meta({ id: 'DeliveryMapCheckpoint' });

/** `GET /v1/orgs/{orgSlug}/initiatives/{initiativeId}/map`. */
export const deliveryMapResponseSchema = z
  .object({
    map: z.object({
      asOf: z.iso
        .date()
        .describe('The day, in UTC, that due dates were compared with.'),
      initiative: z.object({
        id: z.uuid(),
        name: z.string(),
        status: initiativeStatusSchema,
        dueDate: z.iso.date().nullable(),
      }),
      workstreams: z
        .array(z.object({ id: z.uuid(), name: z.string() }))
        .describe('Those of the checkpoints listed, by name.'),
      checkpoints: z
        .array(deliveryMapCheckpointSchema)
        .max(maxMapCheckpoints)
        .describe(
          'Blocked first, then at risk, on track, and closed; within each by due date (none last), then title.',
        ),
      moreCheckpoints: count.describe(
        'How many further checkpoints are not listed.',
      ),
    }),
  })
  .meta({ id: 'DeliveryMapResponse' });
