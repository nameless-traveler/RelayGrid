import { meResponseSchema } from '@relaygrid/contracts';
import { redirect } from 'next/navigation';
import { cache } from 'react';

import { getFromApi } from './api-server';

export interface CurrentUser {
  id: string;
  email: string;
  name: string;
}

/**
 * Asks the API who the visitor is, by sending the visitor's own cookies to
 * `GET /v1/me` (see `getFromApi`). The API decides: a missing, forged, or
 * expired session gets `401`.
 *
 * Returns `null` only for "not signed in". Any other trouble (the API is down,
 * answers 5xx, or sends a body that is not a `/v1/me` response) throws, so the
 * error page shows instead of the visitor being sent to sign in again for a
 * fault that is not theirs.
 */
async function readCurrentUser(): Promise<CurrentUser | null> {
  const response = await getFromApi('/v1/me');

  if (response === null || response.status === 401) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`The API answered ${response.status} to GET /v1/me`);
  }

  return meResponseSchema.parse(await response.json()).user;
}

/** Once per request, however many layouts and pages ask. */
export const fetchCurrentUser = cache(readCurrentUser);

/**
 * Call this in every page that needs a signed-in visitor, and in the layout
 * that frames it: a layout is not run again when the visitor moves between
 * its pages, so a page cannot rely on the layout alone. This only decides
 * where to send the visitor; the API enforces access to data.
 */
export async function requireUser(): Promise<CurrentUser> {
  const user = await fetchCurrentUser();

  if (user === null) {
    redirect('/sign-in');
  }

  return user;
}
