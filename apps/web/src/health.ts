/**
 * Body of the web app's health responses. The web app has no dependencies of
 * its own to check (it calls the API from the browser), and its configuration
 * is validated when the server starts (see `instrumentation.ts`), so a
 * process that answers is both live and ready.
 */
export function healthResponse(): Response {
  return Response.json({ service: 'web', status: 'ok' });
}
