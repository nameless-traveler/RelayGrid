import { activityPageSchema } from '@relaygrid/contracts';
import type { z } from 'zod';

import { read } from './checkpoints';

export type ActivityPage = z.infer<typeof activityPageSchema>;

/** One page of what members did, newest first. For owners and operators only. */
export async function fetchActivity(
  slug: string,
  cursor?: string,
): Promise<ActivityPage> {
  const search =
    cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;

  return activityPageSchema.parse(
    await read(
      `/v1/orgs/${encodeURIComponent(slug)}/activity${search}`,
      '/v1/orgs/:slug/activity',
    ),
  );
}
