import { getAuthSession, type createSessionGuard } from '../auth/plugin.js';
import type { ApiFastifyInstance } from '../types.js';

import {
  createMemberGuard,
  getTenant,
  rejectClientOrganizationId,
  requireRole,
} from './context.js';
import type { OrganizationService } from './port.js';
import { createOrganizationBody } from './schema.js';

type SessionGuard = ReturnType<typeof createSessionGuard>;

export interface OrganizationRoutesOptions {
  readonly organizations: OrganizationService;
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
  { organizations, requireSession }: OrganizationRoutesOptions,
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
      const body = createOrganizationBody.safeParse(request.body);

      if (!body.success) {
        return reply.code(400).send({
          error: {
            code: 'validation_failed',
            message: 'The organization details are not valid.',
            // Field names only; the rejected values are never echoed back.
            fields: [
              ...new Set(body.error.issues.map((i) => i.path.join('.'))),
            ],
          },
        });
      }

      const result = await organizations.create(
        getAuthSession(request).user.id,
        body.data,
      );

      if (!result.ok) {
        return reply.code(409).send({
          error: {
            code: 'slug_taken',
            message: 'That slug is already in use.',
          },
        });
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

          return {
            members: await organizations.listMembers(
              member.userId,
              organization.id,
            ),
          };
        },
      );

      done();
    },
    { prefix: '/v1/orgs/:orgSlug' },
  );
}
