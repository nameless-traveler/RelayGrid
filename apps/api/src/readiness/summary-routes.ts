import { maxReasons } from '@relaygrid/contracts';
import {
  summarizeCheckpoint,
  summarizeInitiative,
  type Reason,
} from '@relaygrid/domain';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { notFound } from '../http/errors.js';
import { readIdParam } from '../http/params.js';
import { getTenant } from '../organizations/context.js';

import type { ReadinessFactsService } from './port.js';

export interface ReadinessSummaryRoutesOptions {
  readonly summaries: ReadinessFactsService;
}

/** Who is acting and for which organization, from the verified tenant only. */
function contextOf(request: FastifyRequest) {
  const { organization, member } = getTenant(request);

  return { userId: member.userId, organizationId: organization.id };
}

/** Due dates are calendar dates without a zone; they are compared in UTC. */
const todayInUtc = () => new Date().toISOString().slice(0, 10);

const capped = (reasons: readonly Reason[]) => ({
  reasons: reasons.slice(0, maxReasons),
  moreReasons: Math.max(0, reasons.length - maxReasons),
});

/**
 * The readiness of a checkpoint and of an initiative, worked out on each
 * request from the records (never stored). Every member may read them: they
 * name records, not people. Call this inside the scoped plugin of
 * `registerOrganizationRoutes`, so the tenant guards have run.
 */
export function registerReadinessSummaryRoutes(
  scope: FastifyInstance,
  { summaries }: ReadinessSummaryRoutesOptions,
): void {
  scope.get('/checkpoints/:checkpointId/readiness', async (request) => {
    const id = readIdParam(request, 'checkpointId', 'Checkpoint not found.');
    const facts = await summaries.forCheckpoint(contextOf(request), id);

    if (!facts) {
      throw notFound('Checkpoint not found.');
    }

    const asOf = todayInUtc();
    const { level, checks, reasons } = summarizeCheckpoint(facts, asOf);

    return { readiness: { asOf, level, checks, ...capped(reasons) } };
  });

  scope.get('/initiatives/:initiativeId/readiness', async (request) => {
    const id = readIdParam(request, 'initiativeId', 'Initiative not found.');
    const facts = await summaries.forInitiative(contextOf(request), id);

    if (!facts) {
      throw notFound('Initiative not found.');
    }

    const asOf = todayInUtc();
    const { level, checkpoints, reasons } = summarizeInitiative(facts, asOf);

    return { readiness: { asOf, level, checkpoints, ...capped(reasons) } };
  });
}
