import {
  maxMapBlockers,
  maxMapCheckpoints,
  maxReasons,
} from '@relaygrid/contracts';
import {
  summarizeCheckpoint,
  summarizeInitiative,
  type ReadinessLevel,
  type Reason,
} from '@relaygrid/domain';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { notFound } from '../http/errors.js';
import { readIdParam } from '../http/params.js';
import { getTenant } from '../organizations/context.js';
import { maskAssignees } from '../organizations/privacy.js';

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

/** Most severe first, so a cut map never drops what holds the work back. */
const levelOrder: Record<ReadinessLevel, number> = {
  blocked: 0,
  at_risk: 1,
  on_track: 2,
  closed: 3,
};

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Unfinished blockers first, then cancelled, then completed. */
const blockerOrder = (status: string) =>
  status === 'completed' ? 2 : status === 'cancelled' ? 1 : 0;

/**
 * The readiness of a checkpoint and of an initiative, and the initiative's
 * delivery map, worked out on each request from the records (never stored).
 * Every member may read them: the summaries name records, not people, and the
 * map's assignees are masked. Call this inside the scoped plugin of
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

  scope.get('/initiatives/:initiativeId/map', async (request) => {
    const id = readIdParam(request, 'initiativeId', 'Initiative not found.');
    const facts = await summaries.forMap(contextOf(request), id);

    if (!facts) {
      throw notFound('Initiative not found.');
    }

    const asOf = todayInUtc();
    const ordered = facts.checkpoints
      .map((checkpoint) => ({
        ...checkpoint,
        ...summarizeCheckpoint(checkpoint, asOf),
      }))
      .sort(
        (a, b) =>
          levelOrder[a.level] - levelOrder[b.level] ||
          // No date sorts after every date.
          compareText(a.dueDate ?? '9999', b.dueDate ?? '9999') ||
          compareText(a.title, b.title) ||
          compareText(a.id, b.id),
      );
    const listed = ordered.slice(0, maxMapCheckpoints);
    const used = new Set(listed.map((checkpoint) => checkpoint.workstreamId));

    return {
      map: {
        asOf,
        initiative: facts.initiative,
        workstreams: facts.workstreams.filter(({ id }) => used.has(id)),
        // Field by field, so nothing else about a checkpoint slips out.
        checkpoints: listed.map((checkpoint) => {
          const blockers = [...checkpoint.blockers].sort(
            (a, b) =>
              blockerOrder(a.status) - blockerOrder(b.status) ||
              compareText(a.title, b.title) ||
              compareText(a.id, b.id),
          );

          return maskAssignees(request, {
            id: checkpoint.id,
            title: checkpoint.title,
            workstreamId: checkpoint.workstreamId,
            status: checkpoint.status,
            dueDate: checkpoint.dueDate,
            completedAt: checkpoint.completedAt,
            level: checkpoint.level,
            checks: checkpoint.checks,
            assigneeUserIds: checkpoint.assigneeUserIds,
            blockers: blockers.slice(0, maxMapBlockers),
            moreBlockers: Math.max(0, blockers.length - maxMapBlockers),
          });
        }),
        moreCheckpoints: ordered.length - listed.length,
      },
    };
  });
}
