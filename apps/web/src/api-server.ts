import { cookies } from 'next/headers';

import { loadWebConfiguration } from './environment';

/**
 * `GET`s a path of the API as the visitor: their own cookies go along, and
 * nothing is cached, because the answer is theirs alone. This runs on the web
 * server; the browser never calls the API from here.
 *
 * Returns `null` when the visitor has no cookies at all, which can only mean
 * they are not signed in, so there is nothing to ask. Everything else is the
 * API's answer, whatever its status.
 */
export async function getFromApi(path: string): Promise<Response | null> {
  const cookie = (await cookies()).toString();

  if (cookie === '') {
    return null;
  }

  const { API_INTERNAL_URL } = loadWebConfiguration(process.env);

  return fetch(new URL(path, API_INTERNAL_URL), {
    headers: { accept: 'application/json', cookie },
    cache: 'no-store',
  });
}

/** As `getFromApi`, for a `POST` that only reads, with a JSON body. */
export async function postToApi(
  path: string,
  body: object,
): Promise<Response | null> {
  const cookie = (await cookies()).toString();

  if (cookie === '') {
    return null;
  }

  const { API_INTERNAL_URL } = loadWebConfiguration(process.env);

  return fetch(new URL(path, API_INTERNAL_URL), {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      cookie,
    },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
}
