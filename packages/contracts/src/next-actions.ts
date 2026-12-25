import { z } from 'zod';

import { readinessReasonSchema } from './readiness.js';

/** The values of the rules in `packages/domain`; a test compares them. */
export const nextActionGroups = [
  'attention',
  'due_soon',
  'ready',
  'waiting',
] as const;

/** The queue lists at most this many items, and at most 10 reasons of each. */
export const maxNextActions = 100;
export const maxNextActionReasons = 10;

export const nextActionSchema = z
  .object({
    kind: z.enum(['checkpoint', 'readiness_check', 'decision']),
    id: z.uuid().describe('Of the record that `kind` names.'),
    title: z.string(),
    because: z
      .enum(['assigned_to_you', 'you_own_it'])
      .describe('Why it is in your queue.'),
    group: z
      .enum(nextActionGroups)
      .describe(
        '`attention`: past due, a failed check, or a cancelled blocker. `due_soon`: due within 7 days. `ready`: the rest. `waiting`: a checkpoint that still depends on an unfinished one.',
      ),
    dueDate: z.iso
      .date()
      .nullable()
      .describe('A readiness check is due when its checkpoint is.'),
    initiative: z.object({ id: z.uuid(), name: z.string() }),
    checkpoint: z
      .object({ id: z.uuid(), title: z.string(), workstreamId: z.uuid() })
      .nullable()
      .describe('The checkpoint it is, or is on; null for a decision.'),
    reasons: z
      .array(readinessReasonSchema)
      .max(maxNextActionReasons)
      .describe('What holds it back or puts it at risk, blocking first.'),
    moreReasons: z.int().nonnegative(),
  })
  .meta({ id: 'NextAction' });

/** `GET /v1/orgs/{orgSlug}/next-actions`. */
export const nextActionsResponseSchema = z
  .object({
    nextActions: z.object({
      asOf: z.iso
        .date()
        .describe('The day, in UTC, that due dates were compared with.'),
      items: z
        .array(nextActionSchema)
        .max(maxNextActions)
        .describe(
          'By `group` in the order of its values as described, then due date (none last), then title.',
        ),
      moreItems: z.int().nonnegative(),
    }),
  })
  .meta({ id: 'NextActionsResponse' });
