import { createOrganizationBodySchema } from '@relaygrid/contracts';

import { getAuthSession, type createSessionGuard } from '../auth/plugin.js';
import { conflict } from '../http/errors.js';
import { buildPage, parsePage } from '../http/pagination.js';
import { parseRequest } from '../http/validation.js';
import type { ActivityService } from '../activity/port.js';
import { registerActivityRoutes } from '../activity/routes.js';
import {
  registerInvitationRoutes,
  type InvitationRoutesOptions,
} from '../invitations/routes.js';
import type { MemberService } from '../members/port.js';
import { registerMemberRoutes } from '../members/routes.js';
import type { InboxService } from '../notifications/port.js';
import { registerNotificationRoutes } from '../notifications/routes.js';
import {
  registerChangeStream,
  type ChangeStreamTiming,
} from '../notifications/stream.js';
import type { CheckpointService } from '../checkpoints/port.js';
import { registerCheckpointRoutes } from '../checkpoints/routes.js';
import {
  registerAttachmentRoutes,
  type AttachmentRoutesOptions,
} from '../attachments/routes.js';
import type { DependencyService } from '../dependencies/port.js';
import { registerDependencyRoutes } from '../dependencies/routes.js';
import type { InitiativeService } from '../initiatives/port.js';
import type {
  DecisionService,
  ReadinessCheckService,
  ReadinessFactsService,
} from '../readiness/port.js';
import {
  registerDecisionRoutes,
  registerReadinessCheckRoutes,
} from '../readiness/routes.js';
import { registerReadinessSummaryRoutes } from '../readiness/summary-routes.js';
import { registerInitiativeRoutes } from '../initiatives/routes.js';
import type { WorkstreamService } from '../workstreams/port.js';
import { registerWorkstreamRoutes } from '../workstreams/routes.js';
import type { ApiFastifyInstance } from '../types.js';

import {
  createMemberGuard,
  getTenant,
  rejectClientOrganizationId,
  requireRole,
} from './context.js';
import type { OrganizationService } from './port.js';

type SessionGuard = ReturnType<typeof createSessionGuard>;

export interface OrganizationRoutesOptions {
  readonly organizations: OrganizationService;
  /** Enables the initiative routes under `/v1/orgs/:orgSlug`. */
  readonly activity?: ActivityService | undefined;
  readonly inbox?: InboxService | undefined;
  readonly invitations?: InvitationRoutesOptions | undefined;
  readonly members?: MemberService | undefined;
  readonly changeStream?: ChangeStreamTiming | undefined;
  readonly files?: AttachmentRoutesOptions | undefined;
  readonly checkpoints?: CheckpointService | undefined;
  readonly dependencies?: DependencyService | undefined;
  readonly checks?: ReadinessCheckService | undefined;
  readonly decisions?: DecisionService | undefined;
  readonly summaries?: ReadinessFactsService | undefined;
  readonly initiatives?: InitiativeService | undefined;
  readonly workstreams?: WorkstreamService | undefined;
  /** Rejects requests without a session; sets `request.authSession`. */
  readonly requireSession: SessionGuard;
}

/**
 * `GET` and `POST /v1/orgs` (list the caller's organizations, create one) and
 * the first routes under `/v1/orgs/:orgSlug`, where every route is guarded by
 * session, then membership, then the no-client-organization-id rule.
 */
export function registerOrganizationRoutes(
  server: ApiFastifyInstance,
  {
    activity,
    inbox,
    invitations,
    members,
    changeStream,
    files,
    checkpoints,
    checks,
    decisions,
    dependencies,
    initiatives,
    organizations,
    requireSession,
    summaries,
    workstreams,
  }: OrganizationRoutesOptions,
): void {
  server.decorateRequest('tenant', null);

  server.get('/v1/orgs', { preHandler: requireSession }, async (request) => ({
    organizations: await organizations.listForUser(
      getAuthSession(request).user.id,
    ),
  }));

  server.post(
    '/v1/orgs',
    { preHandler: requireSession },
    async (request, reply) => {
      const body = parseRequest(createOrganizationBodySchema, request.body);
      const result = await organizations.create(
        getAuthSession(request).user.id,
        body,
      );

      if (!result.ok) {
        throw conflict('slug_taken', 'That slug is already in use.');
      }

      return reply.code(201).send({ organization: result.organization });
    },
  );

  // Scoped so the tenant guards apply to everything under the slug and to
  // nothing else; a route added here cannot forget them.
  void server.register(
    (scope, _options, done) => {
      scope.addHook('preHandler', requireSession);
      scope.addHook('preHandler', createMemberGuard(organizations));
      scope.addHook('preHandler', rejectClientOrganizationId);

      // Any active member, whatever the role.
      scope.get('', (request) => {
        const { organization, member } = getTenant(request);

        return { organization: { ...organization, role: member.role } };
      });

      // Owners and operators only: the first role-checked action.
      scope.get(
        '/members',
        { preHandler: requireRole('owner', 'operator') },
        async (request) => {
          const { organization, member } = getTenant(request);
          const { limit, after } = parsePage(request.query, [
            'string',
            'string',
          ]);
          const rows = await organizations.listMembers(
            member.userId,
            organization.id,
            { limit: limit + 1, after },
          );

          return buildPage(rows, limit, (row) => [row.name, row.email]);
        },
      );

      if (members) {
        registerMemberRoutes(scope, { members });
      }

      if (invitations) {
        registerInvitationRoutes(scope, invitations);
      }

      if (initiatives) {
        registerInitiativeRoutes(scope, { initiatives });
      }

      if (workstreams) {
        registerWorkstreamRoutes(scope, { workstreams });
      }

      if (checkpoints) {
        registerCheckpointRoutes(scope, { checkpoints });
      }

      if (files) {
        registerAttachmentRoutes(scope, files);
      }

      if (dependencies) {
        registerDependencyRoutes(scope, { dependencies });
      }

      if (checks) {
        registerReadinessCheckRoutes(scope, { readinessChecks: checks });
      }

      if (decisions) {
        registerDecisionRoutes(scope, { decisions });
      }

      if (summaries) {
        registerReadinessSummaryRoutes(scope, { summaries });
      }

      if (activity) {
        registerActivityRoutes(scope, { activity });
      }

      if (inbox) {
        registerNotificationRoutes(scope, { inbox });
        registerChangeStream(scope, { inbox, ...changeStream });
      }

      done();
    },
    { prefix: '/v1/orgs/:orgSlug' },
  );
}
