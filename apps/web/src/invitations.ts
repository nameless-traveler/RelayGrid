import {
  errorBodySchema,
  invitationOfferResponseSchema,
  invitationPageSchema,
  type InvitationOfferResponse,
  type InvitationPageResponse,
} from '@relaygrid/contracts';
import { notFound, redirect } from 'next/navigation';

import { getFromApi, postToApi } from './api-server';

/**
 * The invitations that wait (`GET /v1/orgs/:slug/invitations`), with the roles
 * the visitor may invite. The API gives them to owners and operators only, so
 * anyone else gets a not-found page. At most 50 can wait, so one page is all.
 */
export async function fetchInvitations(
  slug: string,
): Promise<InvitationPageResponse> {
  const response = await getFromApi(
    `/v1/orgs/${encodeURIComponent(slug)}/invitations?limit=100`,
  );

  if (response === null || response.status === 401) {
    redirect('/sign-in');
  }

  if (response.status === 403 || response.status === 404) {
    notFound();
  }

  if (!response.ok) {
    throw new Error(
      `The API answered ${response.status} to GET /v1/orgs/:slug/invitations`,
    );
  }

  return invitationPageSchema.parse(await response.json());
}

export type LookedUp =
  | { kind: 'offer'; offer: InvitationOfferResponse['invitation'] }
  | { kind: 'other_address' }
  | { kind: 'invalid' };

/** What the invitation behind `token` offers this visitor. */
export async function lookUpInvitation(token: string): Promise<LookedUp> {
  const response = await postToApi('/v1/invitations/lookup', { token });

  if (response === null || response.status === 401) {
    redirect('/sign-in');
  }

  if (response.status === 200) {
    const { invitation } = invitationOfferResponseSchema.parse(
      await response.json(),
    );

    return { kind: 'offer', offer: invitation };
  }

  const body = errorBodySchema.safeParse(
    await response.json().catch(() => undefined),
  );
  const code = body.success ? body.data.error.code : '';

  if (code === 'invitation_for_other_address') {
    return { kind: 'other_address' };
  }

  if (code === 'invitation_invalid') {
    return { kind: 'invalid' };
  }

  throw new Error(
    `The API answered ${response.status} to POST /v1/invitations/lookup`,
  );
}
