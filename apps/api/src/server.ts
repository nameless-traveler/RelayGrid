import { randomUUID } from 'node:crypto';

import {
  evaluateReadiness,
  type Logger,
  type ReadinessCheck,
  type Span,
  type Telemetry,
} from '@relaygrid/observability';
import Fastify, { LogController } from 'fastify';

import { registerAuth } from './auth/plugin.js';
import type { AuthPort } from './auth/port.js';
import { registerErrorHandling } from './http/error-handler.js';
import type { ActivityService } from './activity/port.js';
import type { CheckpointService } from './checkpoints/port.js';
import type { AttachmentRoutesOptions } from './attachments/routes.js';
import type { DependencyService } from './dependencies/port.js';
import type {
  DecisionService,
  ReadinessCheckService,
  ReadinessFactsService,
} from './readiness/port.js';
import type { InitiativeService } from './initiatives/port.js';
import {
  registerInvitationAccessRoutes,
  type InvitationRoutesOptions,
} from './invitations/routes.js';
import type { MemberService } from './members/port.js';
import type { InboxService } from './notifications/port.js';
import type { ChangeStreamTiming } from './notifications/stream.js';
import type { OrganizationService } from './organizations/port.js';
import { registerOrganizationRoutes } from './organizations/routes.js';
import type { WorkstreamService } from './workstreams/port.js';

import type { ApiFastifyInstance } from './types.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ApiServerOptions {
  logger: Logger;
  /** Traces each request; errors are reported through the logger. */
  telemetry?: Telemetry;
  /** Dependencies that must be reachable before the API reports ready. */
  readinessChecks?: readonly ReadinessCheck[];
  /** Enables sign-in and protected routes when provided. */
  auth?: AuthPort;
  /** The header the front proxy puts the client's address in. */
  clientIpHeader?: string | undefined;
  /** Enables the organization routes; needs `auth` for the session guard. */
  organizations?: OrganizationService;
  /** Adds the activity route inside the organization routes. */
  activity?: ActivityService;
  /** Adds the notification routes inside the organization routes. */
  inbox?: InboxService;
  /** Adds the routes of one member: read, change role, remove. */
  members?: MemberService;
  /** Adds inviting to the organization routes, and accepting. */
  invitations?: InvitationRoutesOptions;
  /** How often the change stream looks and how long it lasts; tests shorten it. */
  changeStream?: ChangeStreamTiming;
  /** Enables the attachment routes: the records and where the files go. */
  files?: AttachmentRoutesOptions;
  /** Adds the checkpoint routes inside the organization routes. */
  checkpoints?: CheckpointService;
  /** Adds the dependency routes inside the organization routes. */
  dependencies?: DependencyService;
  /** Adds the readiness check routes inside the organization routes. */
  checks?: ReadinessCheckService;
  /** Adds the decision routes inside the organization routes. */
  decisions?: DecisionService;
  /** Adds the readiness summary routes inside the organization routes. */
  summaries?: ReadinessFactsService;
  /** Adds the initiative routes inside the organization routes. */
  initiatives?: InitiativeService;
  /** Adds the workstream routes inside the organization routes. */
  workstreams?: WorkstreamService;
}

function getCorrelationId(header: string | string[] | undefined): string {
  // Only a UUID: anything else would put a caller's text on every log line.
  if (typeof header === 'string' && uuid.test(header)) {
    return header;
  }

  return randomUUID();
}

/** A span per request, named by the route's template and never the path. */
function traceRequests(server: ApiFastifyInstance, telemetry: Telemetry): void {
  const spans = new WeakMap<object, Span>();

  server.addHook('onRequest', (request, _reply, done) => {
    const route = request.routeOptions.url;

    // Health checks would drown the rest.
    if (route && !route.startsWith('/health/')) {
      spans.set(
        request,
        telemetry.startSpan(`${request.method} ${route}`, {
          'http.request.method': request.method,
          'http.route': route,
          // A caller can choose its own id; only ids like ours leave.
          ...(uuid.test(request.id) && {
            'relaygrid.correlation_id': request.id,
          }),
        }),
      );
    }

    done();
  });
  server.addHook('onResponse', (request, reply, done) => {
    spans
      .get(request)
      ?.end({ status: reply.statusCode, failed: reply.statusCode >= 500 });
    done();
  });
  server.addHook('onRequestAbort', (request, done) => {
    spans.get(request)?.end();
    done();
  });
}

export function createApiServer({
  auth,
  clientIpHeader,
  activity,
  inbox,
  invitations,
  members,
  changeStream,
  files,
  checkpoints,
  dependencies,
  checks,
  decisions,
  summaries,
  initiatives,
  logger,
  organizations,
  readinessChecks = [],
  telemetry,
  workstreams,
}: ApiServerOptions) {
  const server = Fastify({
    genReqId: (request) => getCorrelationId(request.headers['x-request-id']),
    loggerInstance: logger,
    logController: new LogController({ requestIdLogLabel: 'correlationId' }),
  });

  registerErrorHandling(server);

  // Set on the response itself, so streams and answers written directly get
  // it too. The API answers data, never a page a browser should interpret.
  server.addHook('onRequest', (_request, reply, done) => {
    reply.raw.setHeader('X-Content-Type-Options', 'nosniff');
    done();
  });

  if (telemetry?.enabled) traceRequests(server, telemetry);

  server.get('/health/live', () => ({ service: 'api', status: 'ok' }));
  server.get('/health/ready', async (request, reply) => {
    const ready = await evaluateReadiness(readinessChecks, request.log);

    if (!ready) {
      return reply.code(503).send({ service: 'api', status: 'unavailable' });
    }

    return { service: 'api', status: 'ready' };
  });

  if (auth) {
    const requireSession = registerAuth(server, auth, clientIpHeader);

    if (organizations) {
      registerOrganizationRoutes(server, {
        activity,
        inbox,
        invitations,
        members,
        changeStream,
        files,
        checkpoints,
        dependencies,
        checks,
        decisions,
        summaries,
        initiatives,
        organizations,
        requireSession,
        workstreams,
      });
    }

    if (invitations) {
      registerInvitationAccessRoutes(server, {
        invitations: invitations.invitations,
        requireSession,
      });
    }
  }

  return server;
}
