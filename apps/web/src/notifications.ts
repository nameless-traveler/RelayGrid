import {
  notificationPageSchema,
  notificationPreferencesResponseSchema,
} from '@relaygrid/contracts';
import type { z } from 'zod';

import { read } from './checkpoints';

export type Inbox = z.infer<typeof notificationPageSchema>;
export type Notification = Inbox['items'][number];
export type NotificationPreferences = z.infer<
  typeof notificationPreferencesResponseSchema
>['preferences'];

const organization = (slug: string) => `/v1/orgs/${encodeURIComponent(slug)}`;

/** One page of the signed-in member's own notifications, newest first. */
export async function fetchInbox(
  slug: string,
  { cursor, limit }: { cursor?: string | undefined; limit?: number } = {},
): Promise<Inbox> {
  const query = new URLSearchParams();

  if (limit !== undefined) query.set('limit', String(limit));
  if (cursor !== undefined) query.set('cursor', cursor);

  const search = query.size === 0 ? '' : `?${query}`;

  return notificationPageSchema.parse(
    await read(
      `${organization(slug)}/notifications${search}`,
      '/v1/orgs/:slug/notifications',
    ),
  );
}

export async function fetchNotificationPreferences(
  slug: string,
): Promise<NotificationPreferences> {
  return notificationPreferencesResponseSchema.parse(
    await read(
      `${organization(slug)}/notification-preferences`,
      '/v1/orgs/:slug/notification-preferences',
    ),
  ).preferences;
}
