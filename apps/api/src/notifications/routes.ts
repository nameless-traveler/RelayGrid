import {
  readAllNotificationsBodySchema,
  updateNotificationPreferencesBodySchema,
} from '@relaygrid/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { notFound, validationFailed } from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { readIdParam } from '../http/params.js';
import { parseRequest } from '../http/validation.js';
import { getTenant } from '../organizations/context.js';

import type { InboxService } from './port.js';

const uuid = z.uuid();

export interface NotificationRoutesOptions {
  readonly inbox: InboxService;
}

/** Whose inbox: always the caller's, never a value of the request. */
export function contextOf(request: FastifyRequest) {
  const { organization, member } = getTenant(request);

  return { userId: member.userId, organizationId: organization.id };
}

/** Null from the service: the membership ended since the guard looked. */
export function asMember<Result>(result: Result | null): Result {
  if (result === null) throw notFound('Organization not found.');

  return result;
}

/**
 * The caller's notifications and choices under `/v1/orgs/:orgSlug`. Every role
 * has them, and only for themselves. Call this inside the scoped plugin of
 * `registerOrganizationRoutes`. Reading and choosing are not business
 * mutations: they write no activity or outbox event.
 */
export function registerNotificationRoutes(
  scope: FastifyInstance,
  { inbox }: NotificationRoutesOptions,
): void {
  scope.get('/notifications', async (request) => {
    const { limit, after } = parsePage(request.query, ['string']);

    // The key comes from the client and is compared as a uuid.
    if (after && !uuid.safeParse(after[0]).success) {
      throw validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
    }

    const { entries, unread, newest } = asMember(
      await inbox.list(contextOf(request), {
        limit: limit + 1,
        before: after?.[0] ?? null,
      }),
    );
    const page = buildPage(entries, limit, (entry) => [entry.id]);

    return {
      items: page.items,
      nextCursor: page.nextCursor,
      unread,
      readAllMarker: newest,
    };
  });

  scope.post('/notifications/:notificationId/read', async (request, reply) => {
    const id = readIdParam(
      request,
      'notificationId',
      'Notification not found.',
    );
    const found = asMember(await inbox.markRead(contextOf(request), id));

    if (!found) throw notFound('Notification not found.');

    return reply.code(204).send();
  });

  scope.post('/notifications/read-all', async (request, reply) => {
    const { upTo } = parseRequest(readAllNotificationsBodySchema, request.body);
    const found = asMember(await inbox.markAllRead(contextOf(request), upTo));

    if (!found) throw notFound('Notification not found.');

    return reply.code(204).send();
  });

  scope.get('/notification-preferences', async (request) => ({
    preferences: asMember(await inbox.choices(contextOf(request))),
  }));

  scope.patch('/notification-preferences', async (request) => {
    const changes = parseRequest(
      updateNotificationPreferencesBodySchema,
      request.body,
    );

    return {
      preferences: asMember(await inbox.choose(contextOf(request), changes)),
    };
  });
}
