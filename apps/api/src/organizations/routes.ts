import { getAuthSession, type createSessionGuard } from '../auth/plugin.js';
import type { ApiFastifyInstance } from '../types.js';

import type { OrganizationService } from './port.js';
import { createOrganizationBody } from './schema.js';

type SessionGuard = ReturnType<typeof createSessionGuard>;

export interface OrganizationRoutesOptions {
  readonly organizations: OrganizationService;
  /** Rejects requests without a session; sets `request.authSession`. */
  readonly requireSession: SessionGuard;
}

/** `GET` and `POST /v1/orgs`: list the caller's organizations, create one. */
export function registerOrganizationRoutes(
  server: ApiFastifyInstance,
  { organizations, requireSession }: OrganizationRoutesOptions,
): void {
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
}
