import {
  checkpointReadinessResponseSchema,
  decisionPageSchema,
  decisionResponseSchema,
  initiativeReadinessResponseSchema,
  readinessCheckPageSchema,
  readinessCheckResponseSchema,
  readinessReviewPageSchema,
} from '@relaygrid/contracts';
import { cache } from 'react';
import type { z } from 'zod';

import { read } from './checkpoints';

export type CheckpointReadiness = z.infer<
  typeof checkpointReadinessResponseSchema
>['readiness'];
export type InitiativeReadiness = z.infer<
  typeof initiativeReadinessResponseSchema
>['readiness'];
export type CheckPage = z.infer<typeof readinessCheckPageSchema>;
export type Check = CheckPage['items'][number];
export type ReviewPage = z.infer<typeof readinessReviewPageSchema>;
export type Review = ReviewPage['items'][number];
export type DecisionPage = z.infer<typeof decisionPageSchema>;
export type Decision = DecisionPage['items'][number];

const organization = (slug: string) => `/v1/orgs/${encodeURIComponent(slug)}`;

const after = (cursor: string | undefined) =>
  cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;

export async function fetchCheckpointReadiness(
  slug: string,
  checkpointId: string,
): Promise<CheckpointReadiness> {
  return checkpointReadinessResponseSchema.parse(
    await read(
      `${organization(slug)}/checkpoints/${encodeURIComponent(checkpointId)}/readiness`,
      '/v1/orgs/:slug/checkpoints/:id/readiness',
    ),
  ).readiness;
}

export async function fetchInitiativeReadiness(
  slug: string,
  initiativeId: string,
): Promise<InitiativeReadiness> {
  return initiativeReadinessResponseSchema.parse(
    await read(
      `${organization(slug)}/initiatives/${encodeURIComponent(initiativeId)}/readiness`,
      '/v1/orgs/:slug/initiatives/:id/readiness',
    ),
  ).readiness;
}

/** One page of a checkpoint's readiness checks, by title. */
export async function fetchCheckPage(
  slug: string,
  checkpointId: string,
  cursor?: string,
): Promise<CheckPage> {
  return readinessCheckPageSchema.parse(
    await read(
      `${organization(slug)}/checkpoints/${encodeURIComponent(checkpointId)}/readiness-checks${after(cursor)}`,
      '/v1/orgs/:slug/checkpoints/:id/readiness-checks',
    ),
  );
}

/** One readiness check. Cached for one request, so the page and its title ask once. */
export const fetchCheck = cache(
  async (slug: string, checkId: string): Promise<Check> =>
    readinessCheckResponseSchema.parse(
      await read(
        `${organization(slug)}/readiness-checks/${encodeURIComponent(checkId)}`,
        '/v1/orgs/:slug/readiness-checks/:id',
      ),
    ).readinessCheck,
);

/** One page of a check's reviews, newest first. */
export async function fetchCheckReviews(
  slug: string,
  checkId: string,
  cursor?: string,
): Promise<ReviewPage> {
  return readinessReviewPageSchema.parse(
    await read(
      `${organization(slug)}/readiness-checks/${encodeURIComponent(checkId)}/reviews${after(cursor)}`,
      '/v1/orgs/:slug/readiness-checks/:id/reviews',
    ),
  );
}

/** One page of an initiative's decisions, by due date. */
export async function fetchDecisionPage(
  slug: string,
  initiativeId: string,
  cursor?: string,
): Promise<DecisionPage> {
  return decisionPageSchema.parse(
    await read(
      `${organization(slug)}/initiatives/${encodeURIComponent(initiativeId)}/decisions${after(cursor)}`,
      '/v1/orgs/:slug/initiatives/:id/decisions',
    ),
  );
}

/** One decision. Cached for one request, so the page and its title ask once. */
export const fetchDecision = cache(
  async (slug: string, decisionId: string): Promise<Decision> =>
    decisionResponseSchema.parse(
      await read(
        `${organization(slug)}/decisions/${encodeURIComponent(decisionId)}`,
        '/v1/orgs/:slug/decisions/:id',
      ),
    ).decision,
);
