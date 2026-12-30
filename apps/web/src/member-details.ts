import {
  memberDetailsResponseSchema,
  type MemberDetailsResponse,
} from '@relaygrid/contracts';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';

import { getFromApi } from './api-server';

/**
 * One member and what the visitor may do about them. The API tells owners and
 * operators about anyone, and others about themselves; the rest is a
 * not-found page.
 */
async function readMember(
  slug: string,
  userId: string,
): Promise<MemberDetailsResponse> {
  const response = await getFromApi(
    `/v1/orgs/${encodeURIComponent(slug)}/members/${encodeURIComponent(userId)}`,
  );

  if (response === null || response.status === 401) {
    redirect('/sign-in');
  }

  if (response.status === 403 || response.status === 404) {
    notFound();
  }

  if (!response.ok) {
    throw new Error(
      `The API answered ${response.status} to GET /v1/orgs/:slug/members/:userId`,
    );
  }

  return memberDetailsResponseSchema.parse(await response.json());
}

/** Once per request, for the title and the page. */
export const fetchMember = cache(readMember);
