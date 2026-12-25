import { nextActionsResponseSchema } from '@relaygrid/contracts';
import type { z } from 'zod';

import { read } from './checkpoints';

export type NextActions = z.infer<
  typeof nextActionsResponseSchema
>['nextActions'];
export type NextAction = NextActions['items'][number];

/** The signed-in member's own open work in one organization. */
export async function fetchNextActions(slug: string): Promise<NextActions> {
  return nextActionsResponseSchema.parse(
    await read(
      `/v1/orgs/${encodeURIComponent(slug)}/next-actions`,
      '/v1/orgs/:slug/next-actions',
    ),
  ).nextActions;
}
