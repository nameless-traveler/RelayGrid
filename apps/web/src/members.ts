import {
  formerMemberPageSchema,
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

/** What marks the name of someone who is no longer a member. */
const former = (name: string) => `${name} (former member)`;

/**
 * The name of each member by user id, for showing an owner, with those of the
 * former members when they are given.
 */
export function ownerNamesOf(
  members: readonly OrganizationMember[],
  formerNames: Record<string, string> = {},
): Record<string, string> {
  return {
    ...formerNames,
    ...Object.fromEntries(
      members.map((member) => [member.userId, memberName(member)]),
    ),
  };
}

/**
 * What a form offers: the members, and those saved on the record who have
 * left, so that they are shown by name and stay until someone changes them.
 */
export function memberChoices(
  members: readonly OrganizationMember[],
  formerNames: Record<string, string>,
  saved: readonly (string | null)[],
): { userId: string; label: string }[] {
  return [
    ...members.map((member) => ({
      userId: member.userId,
      label: `${memberName(member)} (${member.email})`,
    })),
    ...saved.flatMap((userId) =>
      userId !== null && formerNames[userId] !== undefined
        ? [{ userId, label: formerNames[userId] }]
        : [],
    ),
  ];
}

/** Every page of a list that the API gives to owners and operators only. */
async function readAll<Item>(
  slug: string,
  resource: 'members' | 'former-members',
  schema: {
    parse(body: unknown): { items: Item[]; nextCursor: string | null };
  },
): Promise<Item[]> {
  const items: Item[] = [];
  let cursor: string | null = null;

  for (let page = 0; page < maxPages; page++) {
    const query: string =
      `?limit=${pageSize}` +
      (cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`);
    const response = await getFromApi(
      `/v1/orgs/${encodeURIComponent(slug)}/${resource}${query}`,
    );

    if (response === null || response.status === 401) {
      redirect('/sign-in');
    }

    if (response.status === 404) {
      notFound();
    }

    if (!response.ok) {
      throw new Error(
        `The API answered ${response.status} to GET /v1/orgs/:slug/${resource}`,
      );
    }

    const body = schema.parse(await response.json());

    items.push(...body.items);
    cursor = body.nextCursor;

    if (cursor === null) {
      break;
    }
  }

  return items;
}

/**
 * The active members of the organization (`GET /v1/orgs/:slug/members`),
 * by name. The API gives the list to owners and operators only, so call this
 * for no one else: with `fetchFormerNames` it is the only place names and
 * emails of other members are read. A visitor the API does not know goes to
 * sign-in, an organization they are not in is a not-found page, and any other
 * answer throws, so the error page shows.
 */
export async function fetchMembers(
  slug: string,
): Promise<OrganizationMember[]> {
  return readAll(slug, 'members', organizationMemberPageSchema);
}

/**
 * The former members still on record (`GET /v1/orgs/:slug/former-members`),
 * by user id, each name marked as former. For owners and operators only, like
 * `fetchMembers`.
 */
export async function fetchFormerNames(
  slug: string,
): Promise<Record<string, string>> {
  const items = await readAll(slug, 'former-members', formerMemberPageSchema);

  return Object.fromEntries(
    items.map(({ userId, name }) => [userId, former(name)]),
  );
}
