import { errorBodySchema, listDocumentedRoutes } from '@relaygrid/contracts';
import { createLogger } from '@relaygrid/observability';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AuthPort } from './auth/port.js';
import type { ActivityService } from './activity/port.js';
import type { AttachmentRoutesOptions } from './attachments/routes.js';
import type { CheckpointService } from './checkpoints/port.js';
import type { DependencyService } from './dependencies/port.js';
import type {
  DecisionService,
  ReadinessCheckService,
  ReadinessFactsService,
} from './readiness/port.js';
import type { InitiativeService } from './initiatives/port.js';
import type { InboxService } from './notifications/port.js';
import type { OrganizationService } from './organizations/port.js';
import type { InvitationRoutesOptions } from './invitations/routes.js';
import type { MemberService } from './members/port.js';
import { createApiServer } from './server.js';
import type { WorkstreamService } from './workstreams/port.js';
import { pathsInRouteTable } from './testing/route-table.js';

/**
 * The OpenAPI document is generated from @relaygrid/contracts, so it can only
 * be wrong in one way that the schemas cannot catch: describing routes that
 * are not there, or missing routes that are. These tests compare it with the
 * routes the API really registers.
 */
describe('OpenAPI document and the API routes', () => {
  const documented = listDocumentedRoutes();
  const server = createApiServer({
    logger: createLogger({ level: 'silent', service: 'api' }),
    // Nobody is signed in.
    auth: {
      handle: () => Promise.resolve(new Response('unused')),
      getSession: () => Promise.resolve(null),
    } satisfies AuthPort,
    activity: {} as ActivityService,
    inbox: {} as InboxService,
    invitations: {} as InvitationRoutesOptions,
    members: {} as MemberService,
    files: {} as AttachmentRoutesOptions,
    checkpoints: {} as CheckpointService,
    dependencies: {} as DependencyService,
    checks: {} as ReadinessCheckService,
    decisions: {} as DecisionService,
    summaries: {} as ReadinessFactsService,
    initiatives: {} as InitiativeService,
    organizations: {} as OrganizationService,
    workstreams: {} as WorkstreamService,
  });

  beforeAll(async () => {
    await server.ready();
  });

  afterAll(async () => {
    await server.close();
  });

  // A new route must be added to the operations in
  // packages/contracts/src/openapi.ts (and `pnpm openapi:generate` run); a
  // removed one must be taken out.
  it('documents every /v1 path that is registered, and only those', () => {
    const registeredPaths = new Set(
      pathsInRouteTable(server.printRoutes({ commonPrefix: false })).filter(
        (path) => path.startsWith('/v1'),
      ),
    );
    const documentedPaths = new Set(
      documented.map((route) => route.split(' ')[1]),
    );

    expect([...registeredPaths].sort()).toEqual([...documentedPaths].sort());
  });

  it('documents the methods of each path, and only those', () => {
    const urls = new Set(documented.map((route) => route.split(' ')[1]!));

    for (const url of urls) {
      for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
        expect(server.hasRoute({ method, url }), `${method} ${url}`).toBe(
          documented.includes(`${method} ${url}`),
        );
      }
    }
  });

  it.each(documented)(
    'answers %s without a session as the document says: 401 with the error body',
    async (route) => {
      const [method, url] = route.split(' ') as [
        'GET' | 'POST' | 'PATCH',
        string,
      ];

      const response = await server.inject({
        method,
        url: url
          .replace(':orgSlug', 'acme')
          .replace(':initiativeId', '22222222-2222-4222-8222-222222222222'),
        ...(method === 'GET' ? {} : { payload: {} }),
      });

      expect(response.statusCode).toBe(401);
      expect(errorBodySchema.parse(response.json()).error.code).toBe(
        'unauthenticated',
      );
    },
  );
});
