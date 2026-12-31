import { z } from 'zod';

import { pageSchema } from './pagination.js';

/** Highest to lowest. The database check on `memberships.role` lists the same values. */
export const membershipRoles = [
  'owner',
  'operator',
  'contributor',
  'viewer',
] as const;

export const membershipRoleSchema = z
  .enum(membershipRoles)
  .meta({ id: 'MembershipRole' });

/** Path segments the web app uses under `/orgs/`, so they cannot be slugs. */
export const reservedSlugs = ['admin', 'api', 'new', 'settings'] as const;

// Same shape as the database check on organizations.slug.
export const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * What a name may not hold: control characters, line and paragraph separators,
 * marks that reverse the direction of text, and half a character.
 */
const unprintable = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}\p{Cs}]/u;

/**
 * Nor what Unicode says to show nothing for (zero-width spaces, soft hyphens,
 * tag characters, blank letters and the like), as a class. The two joiners and
 * the variation selectors stay: Persian, some Indian scripts, and emoji need
 * them.
 */
const invisible =
  /(?!\u200C|\u200D|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}])\p{Default_Ignorable_Code_Point}/u;

/**
 * Whether anything in the name can be seen: a letter, number, punctuation mark,
 * or symbol. Joiners, selectors, and the blank Braille pattern alone cannot.
 */
const hasVisible = (name: string) =>
  /[\p{L}\p{N}\p{P}\p{S}]/u.test(
    name.replace(/\p{Default_Ignorable_Code_Point}|\u2800/gu, ''),
  );

/** One line: the name goes into emails. */
export const organizationNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(
    (name) =>
      !unprintable.test(name) &&
      !invisible.test(name) &&
      // `min` already refuses an empty name, with a message of its own.
      (name === '' || hasVisible(name)),
    {
      message: 'A name is one line without control or invisible characters.',
    },
  );

export const organizationSlugSchema = z
  .string()
  .max(63)
  .regex(slugPattern)
  .refine((slug) => !(reservedSlugs as readonly string[]).includes(slug), {
    message: 'This slug is reserved.',
  });

/** `POST /v1/orgs`. The creator becomes the owner. */
export const createOrganizationBodySchema = z
  .object({
    name: organizationNameSchema.describe('Shown to members.'),
    slug: organizationSlugSchema.describe(
      'Lowercase letters, digits, and single hyphens. Used in `/v1/orgs/{orgSlug}`.',
    ),
  })
  .meta({ id: 'CreateOrganizationRequest' });

/** An organization as seen by one of its members. */
export const organizationSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    role: membershipRoleSchema.describe("The caller's own role."),
  })
  .meta({ id: 'Organization' });

/** `POST /v1/orgs` and `GET /v1/orgs/{orgSlug}`. */
export const organizationResponseSchema = z
  .object({
    organization: organizationSummarySchema,
  })
  .meta({ id: 'OrganizationResponse' });

/** `GET /v1/orgs`. */
export const organizationListResponseSchema = z
  .object({
    organizations: z.array(organizationSummarySchema),
  })
  .meta({ id: 'OrganizationListResponse' });

/** An active member of an organization, as shown to its other members. */
export const organizationMemberSchema = z
  .object({
    userId: z.uuid(),
    name: z.string(),
    email: z.email(),
    role: membershipRoleSchema,
  })
  .meta({ id: 'OrganizationMember' });

/** `GET /v1/orgs/{orgSlug}/members`: ordered by name, then email. */
export const organizationMemberPageSchema = pageSchema(
  organizationMemberSchema,
).meta({ id: 'OrganizationMemberPage' });

export type CreateOrganizationBody = z.infer<
  typeof createOrganizationBodySchema
>;
export type OrganizationSummary = z.infer<typeof organizationSummarySchema>;
export type OrganizationMember = z.infer<typeof organizationMemberSchema>;
