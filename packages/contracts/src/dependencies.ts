import { z } from 'zod';

import { checkpointStatusSchema } from './checkpoints.js';
import { pageSchema } from './pagination.js';

/**
 * How an edge looks from one checkpoint: it is `blocked_by` the other one, or
 * it `blocks` it. The list is in this order, so blockers come first.
 */
export const dependencyDirections = ['blocked_by', 'blocks'] as const;

export const dependencyDirectionSchema = z
  .enum(dependencyDirections)
  .meta({ id: 'DependencyDirection' });

/**
 * `POST /v1/orgs/{orgSlug}/dependencies`. The edge's own id is never sent: the
 * server generates it, so an unknown key is refused instead of ignored.
 */
export const createDependencyBodySchema = z
  .strictObject({
    fromCheckpointId: z
      .uuid()
      .describe('The checkpoint that blocks: it has to be finished first.'),
    toCheckpointId: z
      .uuid()
      .describe('The checkpoint that is blocked by `fromCheckpointId`.'),
  })
  .meta({ id: 'CreateDependencyRequest' });

/** An edge "`from` blocks `to`". */
export const dependencySchema = z
  .object({
    id: z.uuid(),
    fromCheckpointId: z.uuid(),
    toCheckpointId: z.uuid(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Dependency' });

export const dependencyResponseSchema = z
  .object({ dependency: dependencySchema })
  .meta({ id: 'DependencyResponse' });

/**
 * One edge as seen from a checkpoint, with enough about the checkpoint at the
 * other end to show and link it, whichever initiative it is in. It names no
 * member.
 */
export const checkpointDependencySchema = z
  .object({
    id: z.uuid().describe('The id of the edge, which removing it takes.'),
    direction: dependencyDirectionSchema,
    createdAt: z.iso.datetime(),
    checkpoint: z.object({
      id: z.uuid(),
      title: z.string(),
      status: checkpointStatusSchema,
      dueDate: z.iso.date().nullable(),
      workstreamId: z.uuid(),
      workstreamName: z.string(),
      initiativeId: z.uuid(),
      initiativeName: z.string(),
    }),
  })
  .meta({ id: 'CheckpointDependency' });

/**
 * `GET .../checkpoints/{checkpointId}/dependencies`: what blocks it, then what
 * it blocks, each by the other checkpoint's title, then the edge's id.
 */
export const checkpointDependencyPageSchema = pageSchema(
  checkpointDependencySchema,
).meta({ id: 'CheckpointDependencyPage' });

export type CreateDependencyBody = z.infer<typeof createDependencyBodySchema>;
export type DependencyResponse = z.infer<typeof dependencyResponseSchema>;
