import { z } from 'zod';

/** Path segments the web app uses under `/orgs/`, so they cannot be slugs. */
export const reservedSlugs = ['admin', 'api', 'new', 'settings'] as const;

// Same shape as the database check on organizations.slug.
const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const createOrganizationBody = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z
    .string()
    .max(63)
    .regex(slugPattern)
    .refine((slug) => !(reservedSlugs as readonly string[]).includes(slug), {
      message: 'This slug is reserved.',
    }),
});
