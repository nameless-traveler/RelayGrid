import {
  organizationListResponseSchema,
  organizationResponseSchema,
  type OrganizationSummary,
} from '@relaygrid/contracts';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';

import { getFromApi } from './api-server';

/**
 * Where a signed-in visitor lands without choosing: their organization when
 * they have exactly one. With none they create one, and with several they
 * pick from the list, so there is no single place to go.
 */
export function landingPath(
  organizations: readonly OrganizationSummary[],
): string | null {
  const [only, second] = organizations;

  return only === undefined || second !== undefined
    ? null
    : `/orgs/${only.slug}`;
}

/**
 * The organizations the visitor belongs to (`GET /v1/orgs`). A visitor the
 * API does not know goes to sign-in; any other trouble throws, so the error
 * page shows (see `session.ts`).
 */
export async function fetchOrganizations(): Promise<OrganizationSummary[]> {
  const response = await getFromApi('/v1/orgs');

  if (response === null || response.status === 401) {
    redirect('/sign-in');
  }

  if (!response.ok) {
    throw new Error(`The API answered ${response.status} to GET /v1/orgs`);
  }

  return organizationListResponseSchema.parse(await response.json())
    .organizations;
}

async function readOrganization(slug: string): Promise<OrganizationSummary> {
  const response = await getFromApi(`/v1/orgs/${encodeURIComponent(slug)}`);

  if (response === null || response.status === 401) {
    redirect('/sign-in');
  }

  // The API answers 404 both for a slug that does not exist and for one the
  // visitor is not a member of, and so does this page.
  if (response.status === 404) {
    notFound();
  }

  if (!response.ok) {
    throw new Error(
      `The API answered ${response.status} to GET /v1/orgs/:slug`,
    );
  }

  return organizationResponseSchema.parse(await response.json()).organization;
}

/** One organization the visitor belongs to; once per request and slug. */
export const fetchOrganization = cache(readOrganization);
