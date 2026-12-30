import { z } from 'zod';

import {
  membershipRoleSchema,
  organizationMemberSchema,
} from './organizations.js';

/** `PATCH /v1/orgs/{orgSlug}/members/{userId}`. */
export const updateMemberBodySchema = z
  .strictObject({ role: membershipRoleSchema })
  .meta({ id: 'UpdateMemberRequest' });

export const memberResponseSchema = z
  .object({ member: organizationMemberSchema })
  .meta({ id: 'MemberResponse' });

const count = z.int().min(0);

/** `GET /v1/orgs/{orgSlug}/members/{userId}`. */
export const memberDetailsResponseSchema = z
  .object({
    member: organizationMemberSchema,
    assignableRoles: z
      .array(membershipRoleSchema)
      .describe('The roles the caller may give them; empty when none.'),
    removable: z
      .boolean()
      .describe('Whether the caller may remove them; for oneself, leaving.'),
    unfinishedWork: z
      .object({
        initiatives: count,
        workstreams: count,
        checkpoints: count,
        readinessChecks: count,
        decisions: count,
        invitations: count,
      })
      .describe(
        'What removing them unassigns, and the waiting invitations they sent.',
      ),
  })
  .meta({ id: 'MemberDetailsResponse' });

export type UpdateMemberBody = z.infer<typeof updateMemberBodySchema>;
export type MemberDetailsResponse = z.infer<typeof memberDetailsResponseSchema>;
