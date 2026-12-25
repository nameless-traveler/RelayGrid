import { deliveryMapResponseSchema } from '@relaygrid/contracts';
import { cache } from 'react';
import type { z } from 'zod';

import { read } from './checkpoints';

export type DeliveryMap = z.infer<typeof deliveryMapResponseSchema>['map'];
export type MapCheckpoint = DeliveryMap['checkpoints'][number];

/** An initiative's delivery map. Cached for one request, so the page and its title ask once. */
export const fetchDeliveryMap = cache(
  async (slug: string, initiativeId: string): Promise<DeliveryMap> =>
    deliveryMapResponseSchema.parse(
      await read(
        `/v1/orgs/${encodeURIComponent(slug)}/initiatives/${encodeURIComponent(initiativeId)}/map`,
        '/v1/orgs/:slug/initiatives/:id/map',
      ),
    ).map,
);
