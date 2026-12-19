import {
  workstreamPageSchema,
  workstreamResponseSchema,
} from '@relaygrid/contracts';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import type { z } from 'zod';

import { getFromApi } from './api-server';

export type WorkstreamPage = z.infer<typeof workstreamPageSchema>;
export type Workstream = WorkstreamPage['items'][number];

const base = (slug: string, initiativeId: string) =>
  `/v1/orgs/${encodeURIComponent(slug)}/initiatives/${encodeURIComponent(initiativeId)}/workstreams`;

/**
 * One page of an initiative's workstreams
 * (`GET /v1/orgs/:slug/initiatives/:id/workstreams`), as the visitor's role
 * allows: the API hides other members' ownership from a contributor or viewer,
 * and the page shows what it is given. A visitor the API does not know goes to
 * sign-in; an organization or initiative the visitor cannot see, and a cursor
 * the API refuses, are a not-found page; any other trouble throws (see
 * `session.ts`).
 */
export async function fetchWorkstreamPage(
  slug: string,
  initiativeId: string,
  cursor?: string,
): Promise<WorkstreamPage> {
  const query =
    cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
  const response = await getFromApi(`${base(slug, initiativeId)}${query}`);

  if (response === null || response.status === 401) {
    redirect('/sign-in');
  }

  if (response.status === 404 || response.status === 400) {
    notFound();
  }

  if (!response.ok) {
    throw new Error(
      `The API answered ${response.status} to GET /v1/orgs/:slug/initiatives/:id/workstreams`,
    );
  }

  return workstreamPageSchema.parse(await response.json());
}

/**
 * One workstream (`GET .../workstreams/:workstreamId`). The API answers `404`
 * alike for an organization or initiative the visitor cannot see, a workstream
 * that is not in that initiative, and an id that is not an id, and so does this
 * page. Cached for one request, so the page and its title ask once.
 */
export const fetchWorkstream = cache(
  async (
    slug: string,
    initiativeId: string,
    workstreamId: string,
  ): Promise<Workstream> => {
    const response = await getFromApi(
      `${base(slug, initiativeId)}/${encodeURIComponent(workstreamId)}`,
    );

    if (response === null || response.status === 401) {
      redirect('/sign-in');
    }

    if (response.status === 404) {
      notFound();
    }

    if (!response.ok) {
      throw new Error(
        `The API answered ${response.status} to GET /v1/orgs/:slug/initiatives/:id/workstreams/:id`,
      );
    }

    return workstreamResponseSchema.parse(await response.json()).workstream;
  },
);
