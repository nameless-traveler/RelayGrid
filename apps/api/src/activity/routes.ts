import { activityFilterQuerySchema } from '@relaygrid/contracts';
import type { FastifyInstance } from 'fastify';
import { buildPage, parsePage } from '../http/pagination.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';

import { readEventKey } from './cursor.js';
import type { ActivityService } from './port.js';

export interface ActivityRoutesOptions {
  readonly activity: ActivityService;
}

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
      const key = readEventKey(after);

      const { organization, member } = getTenant(request);
      const rows = await activity.list(
        { userId: member.userId, organizationId: organization.id },
        { limit: limit + 1, after: key, subjectType, subjectId },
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
          subjectName: row.subjectName,
          actorUserId: row.actorUserId,
          payload: row.payload,
          createdAt: row.createdAt,
        })),
        nextCursor: page.nextCursor,
      };
    },
  );
}
