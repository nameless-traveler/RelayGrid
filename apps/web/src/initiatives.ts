import {
  initiativePageSchema,
  initiativeResponseSchema,
  maxCursorLength,
} from '@relaygrid/contracts';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import type { z } from 'zod';

import { getFromApi } from './api-server';

export type InitiativePage = z.infer<typeof initiativePageSchema>;
export type Initiative = InitiativePage['items'][number];

/**
 * The cursor a visitor's address carries (`?after=`), or `undefined` for the
 * first page. The cursor is the API's to read: this only drops what cannot be
 * one (an empty value, or one longer than the API accepts) and takes the first
 * of a repeated parameter.
 */
export function cursorFromSearch(
  value: string | string[] | undefined,
): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;

  return first === undefined || first === '' || first.length > maxCursorLength
    ? undefined
    : first;
}

/**
 * One page of the organization's initiatives (`GET /v1/orgs/:slug/initiatives`),
 * as the visitor's role allows: the API hides other members' ownership from a
 * contributor or viewer, and the page shows what it is given. A visitor the API
 * does not know goes to sign-in; an organization they are not in, and a cursor
 * the API refuses, are a not-found page; any other trouble throws so the error
 * page shows (see `session.ts`).
 */
export async function fetchInitiativePage(
  slug: string,
  cursor?: string,
): Promise<InitiativePage> {
  const query =
    cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
  const response = await getFromApi(
    `/v1/orgs/${encodeURIComponent(slug)}/initiatives${query}`,
  );

  if (response === null || response.status === 401) {
    redirect('/sign-in');
  }

  if (response.status === 404 || response.status === 400) {
    notFound();
  }

  if (!response.ok) {
    throw new Error(
      `The API answered ${response.status} to GET /v1/orgs/:slug/initiatives`,
    );
  }

  return initiativePageSchema.parse(await response.json());
}

/**
 * One initiative (`GET /v1/orgs/:slug/initiatives/:id`), as the visitor's role
 * allows. The API answers `404` alike for an organization the visitor is not
 * in, an initiative that is not in it, and an id that is not an id, and so
 * does this page; a visitor the API does not know goes to sign-in; any other
 * trouble throws. Cached for one request, so the page and its title ask once.
 */
export const fetchInitiative = cache(
  async (slug: string, initiativeId: string): Promise<Initiative> => {
    const response = await getFromApi(
      `/v1/orgs/${encodeURIComponent(slug)}/initiatives/${encodeURIComponent(initiativeId)}`,
    );

    if (response === null || response.status === 401) {
      redirect('/sign-in');
    }

    if (response.status === 404) {
      notFound();
    }

    if (!response.ok) {
      throw new Error(
        `The API answered ${response.status} to GET /v1/orgs/:slug/initiatives/:id`,
      );
    }

    return initiativeResponseSchema.parse(await response.json()).initiative;
  },
);
