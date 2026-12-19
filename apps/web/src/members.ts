import {
  organizationMemberPageSchema,
  type OrganizationMember,
} from '@relaygrid/contracts';
import { notFound, redirect } from 'next/navigation';

import { getFromApi } from './api-server';

/** A page is 100 members; an organization past ten pages is cut there. */
const pageSize = 100;
const maxPages = 10;

/** How a member is named in a list: the name, or the email of a member who has none. */
export function memberName(member: OrganizationMember): string {
  return member.name.trim() === '' ? member.email : member.name;
}

/** The name of each member by user id, for showing an owner. */
export function ownerNamesOf(
  members: readonly OrganizationMember[],
): Record<string, string> {
  return Object.fromEntries(
    members.map((member) => [member.userId, memberName(member)]),
  );
}

/**
 * The active members of the organization (`GET /v1/orgs/:slug/members`),
 * by name. The API gives the list to owners and operators only, so call this
 * for no one else: it is the only place names and emails of other members
 * are read. A visitor the API does not know goes to sign-in, an organization
 * they are not in is a not-found page, and any other answer throws, so the
 * error page shows.
 */
export async function fetchMembers(
  slug: string,
): Promise<OrganizationMember[]> {
  const members: OrganizationMember[] = [];
  let cursor: string | null = null;

  for (let page = 0; page < maxPages; page++) {
    const query: string =
      `?limit=${pageSize}` +
      (cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`);
    const response = await getFromApi(
      `/v1/orgs/${encodeURIComponent(slug)}/members${query}`,
    );

    if (response === null || response.status === 401) {
      redirect('/sign-in');
    }

    if (response.status === 404) {
      notFound();
    }

    if (!response.ok) {
      throw new Error(
        `The API answered ${response.status} to GET /v1/orgs/:slug/members`,
      );
    }

    const body = organizationMemberPageSchema.parse(await response.json());

    members.push(...body.items);
    cursor = body.nextCursor;

    if (cursor === null) {
      break;
    }
  }

  return members;
}
