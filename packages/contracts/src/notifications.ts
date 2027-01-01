import { z } from 'zod';

import { pageSchema } from './pagination.js';

/** The values of `packages/db`; a test compares them. */
export const notificationReasonValues = [
  'assigned',
  'owner',
  'blocker_finished',
  'unassigned',
  'no_longer_owner',
  'blocker_cancelled',
] as const;

export const notificationSchema = z
  .object({
    id: z.uuid(),
    reason: z
      .enum(notificationReasonValues)
      .describe(
        '`assigned`: a checkpoint assigned to you changed. `owner`: a check or decision you own changed. `blocker_finished`: something your checkpoint was waiting on is finished. Work taken from you, never emailed: `unassigned`, you were taken off a checkpoint; `no_longer_owner`, a check or decision is no longer yours; `blocker_cancelled`, something your checkpoint was waiting on was cancelled.',
      ),
    eventType: z
      .string()
      .describe('What happened, for example `checkpoint.completed`.'),
    subject: z
      .object({
        kind: z.enum(['checkpoint', 'readiness_check', 'decision']),
        id: z.uuid(),
        title: z.string().nullable(),
        place: z
          .object({
            initiativeId: z.uuid(),
            workstreamId: z.uuid().nullable(),
            checkpointId: z.uuid().nullable(),
          })
          .nullable()
          .describe('Where to find it; null once it is deleted.'),
      })
      .describe(
        'The record the notification is about: your own, or one that was.',
      ),
    createdAt: z.iso.datetime(),
    readAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'Notification' });

/** `GET /v1/orgs/{orgSlug}/notifications`: newest first. */
export const notificationPageSchema = pageSchema(notificationSchema)
  .extend({
    unread: z
      .int()
      .nonnegative()
      .describe('All your unread ones, not only those on this page.'),
    readAllMarker: z
      .uuid()
      .nullable()
      .describe(
        'Send it to `read-all`, so that what arrives after you looked stays unread.',
      ),
  })
  .meta({ id: 'NotificationPage' });

export const readAllNotificationsBodySchema = z
  .strictObject({ upTo: z.uuid() })
  .meta({ id: 'ReadAllNotificationsRequest' });

const choices = {
  assigned: z
    .boolean()
    .describe(
      'Changes to checkpoints assigned to you, and being taken off one.',
    ),
  owner: z
    .boolean()
    .describe(
      'Changes to checks and decisions you own, and no longer owning one.',
    ),
  blockerFinished: z
    .boolean()
    .describe(
      'When something your checkpoint waits on is finished or cancelled.',
    ),
  email: z
    .boolean()
    .describe(
      'Email you those too, except work taken from you. Off until you turn it on.',
    ),
};

export const notificationPreferencesResponseSchema = z
  .object({ preferences: z.object(choices) })
  .meta({ id: 'NotificationPreferencesResponse' });

export const updateNotificationPreferencesBodySchema = z
  .strictObject(choices)
  .partial()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Send at least one field.',
  })
  .meta({ id: 'UpdateNotificationPreferencesRequest' });
