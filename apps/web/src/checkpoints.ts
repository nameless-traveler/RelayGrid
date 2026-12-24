import {
  checkpointDependencyPageSchema,
  checkpointPageSchema,
  checkpointResponseSchema,
} from '@relaygrid/contracts';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import type { z } from 'zod';

import { getFromApi } from './api-server';

export type CheckpointPage = z.infer<typeof checkpointPageSchema>;
export type Checkpoint = CheckpointPage['items'][number];
export type DependencyPage = z.infer<typeof checkpointDependencyPageSchema>;
export type Dependency = DependencyPage['items'][number];

const organization = (slug: string) => `/v1/orgs/${encodeURIComponent(slug)}`;

const after = (cursor: string | undefined) =>
  cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;

/**
 * The answer to a read, or the page the visitor gets instead: sign-in when the
 * API does not know them, not-found for what they cannot see (and for a cursor
 * it refuses), and the error page for anything else.
 */
export async function read(path: string, route: string): Promise<unknown> {
  const response = await getFromApi(path);

  if (response === null || response.status === 401) {
    redirect('/sign-in');
  }

  if (response.status === 404 || response.status === 400) {
    notFound();
  }

  if (!response.ok) {
    throw new Error(`The API answered ${response.status} to GET ${route}`);
  }

  return response.json();
}

/** One page of a workstream's checkpoints, by due date, as the visitor's role allows. */
export async function fetchCheckpointPage(
  slug: string,
  initiativeId: string,
  workstreamId: string,
  cursor?: string,
): Promise<CheckpointPage> {
  return checkpointPageSchema.parse(
    await read(
      `${organization(slug)}/initiatives/${encodeURIComponent(initiativeId)}/workstreams/${encodeURIComponent(workstreamId)}/checkpoints${after(cursor)}`,
      '/v1/orgs/:slug/initiatives/:id/workstreams/:id/checkpoints',
    ),
  );
}

/** One checkpoint. Cached for one request, so the page and its title ask once. */
export const fetchCheckpoint = cache(
  async (slug: string, checkpointId: string): Promise<Checkpoint> =>
    checkpointResponseSchema.parse(
      await read(
        `${organization(slug)}/checkpoints/${encodeURIComponent(checkpointId)}`,
        '/v1/orgs/:slug/checkpoints/:id',
      ),
    ).checkpoint,
);

/** One page of what blocks a checkpoint, then what it blocks. */
export async function fetchDependencyPage(
  slug: string,
  checkpointId: string,
  cursor?: string,
): Promise<DependencyPage> {
  return checkpointDependencyPageSchema.parse(
    await read(
      `${organization(slug)}/checkpoints/${encodeURIComponent(checkpointId)}/dependencies${after(cursor)}`,
      '/v1/orgs/:slug/checkpoints/:id/dependencies',
    ),
  );
}
