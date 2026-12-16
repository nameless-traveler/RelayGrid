import { activityFilterQuerySchema } from '@relaygrid/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { validationFailed } from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';

import type { ActivityService } from './port.js';

export interface ActivityRoutesOptions {
  readonly activity: ActivityService;
}

/** Events are never newer than now, and the cursor must stay a number that SQL can add safely. */
const latestCursorMicros = Date.parse('2101-01-01T00:00:00Z') * 1000;
const uuid = z.uuid();

/**
 * The activity route under `/v1/orgs/:orgSlug`. Call this inside the scoped
 * plugin of `registerOrganizationRoutes`, so the session, membership, and
 * no-client-organization-id guards have already run. Only owners and
 * operators read: the feed names who did what, and a contributor or viewer
 * must not learn about other members' work.
 */
export function registerActivityRoutes(
  scope: FastifyInstance,
  { activity }: ActivityRoutesOptions,
): void {
  scope.get(
    '/activity',
    { preHandler: requireRole('owner', 'operator') },
    async (request) => {
      const { limit, after } = parsePage(request.query, ['number', 'string']);
      const { subjectType, subjectId } = parseRequest(
        activityFilterQuerySchema,
        request.query,
      );

      // The key comes from the client: a time that is not whole microseconds in
      // a sane range, or an id that is not a uuid, must be a 400 here and never
      // a database error.
      if (
        after &&
        (!Number.isInteger(after[0]) ||
          after[0] < 0 ||
          after[0] > latestCursorMicros ||
          !uuid.safeParse(after[1]).success)
      ) {
        throw validationFailed([{ path: 'cursor', code: 'invalid_cursor' }]);
      }

      const { organization, member } = getTenant(request);
      const rows = await activity.list(
        { userId: member.userId, organizationId: organization.id },
        { limit: limit + 1, after, subjectType, subjectId },
      );
      const page = buildPage(rows, limit, (row) => [
        row.createdAtMicros,
        row.id,
      ]);

      return {
        // Field by field: the exact time is for the cursor only.
        items: page.items.map((row) => ({
          id: row.id,
          type: row.type,
          subjectType: row.subjectType,
          subjectId: row.subjectId,
          actorUserId: row.actorUserId,
          payload: row.payload,
          createdAt: row.createdAt,
        })),
        nextCursor: page.nextCursor,
      };
    },
  );
}
