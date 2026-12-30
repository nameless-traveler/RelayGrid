import { z } from 'zod';

import { membershipRoleSchema } from './organizations.js';

/** 32 random bytes as base64url. Treat it like a password. */
export const invitationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** `POST /v1/orgs/{orgSlug}/invitations`. */
export const createInvitationBodySchema = z
  .strictObject({
    email: z
      .email()
      .max(254)
      .describe('Where the invitation is sent. Compared without case.'),
    role: membershipRoleSchema,
  })
  .meta({ id: 'CreateInvitationRequest' });

export const invitationSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    role: membershipRoleSchema,
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'Invitation' });

export const invitationResponseSchema = z
  .object({ invitation: invitationSchema })
  .meta({ id: 'InvitationResponse' });

/** `GET /v1/orgs/{orgSlug}/invitations`: those that wait, by address. */
export const invitationPageSchema = z
  .object({
    items: z.array(
      invitationSchema.extend({
        canWithdraw: z
          .boolean()
          .describe('Whether the caller may withdraw or replace it.'),
      }),
    ),
    nextCursor: z.string().nullable(),
    invitableRoles: z
      .array(membershipRoleSchema)
      .describe('The roles the caller may invite.'),
  })
  .meta({ id: 'InvitationPage' });

/** `POST /v1/invitations/lookup` and `/accept`: the token from the email. */
export const invitationTokenBodySchema = z
  .strictObject({ token: invitationTokenSchema })
  .meta({ id: 'InvitationTokenRequest' });

export const invitationOfferResponseSchema = z
  .object({
    invitation: z.object({
      organization: z.object({ name: z.string(), slug: z.string() }),
      role: membershipRoleSchema,
    }),
  })
  .meta({ id: 'InvitationOfferResponse' });

export const invitationAcceptedResponseSchema = z
  .object({ organization: z.object({ slug: z.string() }) })
  .meta({ id: 'InvitationAcceptedResponse' });

export type InvitationRole = z.infer<typeof membershipRoleSchema>;
export type CreateInvitationBody = z.infer<typeof createInvitationBodySchema>;
export type InvitationResponse = z.infer<typeof invitationSchema>;
export type InvitationPageResponse = z.infer<typeof invitationPageSchema>;
export type InvitationOfferResponse = z.infer<
  typeof invitationOfferResponseSchema
>;
