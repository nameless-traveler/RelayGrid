import { createHmac, randomBytes } from 'node:crypto';
import type { OutgoingHttpHeaders } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

import type { FastifyInstance } from 'fastify';

import type { InboxService } from './port.js';
import { asMember, contextOf } from './routes.js';

/** Each open stream asks the database, so one member cannot hold many. */
const streamsPerUser = 8;

export interface ChangeStreamTiming {
  /** How often the database is asked. */
  readonly intervalMs?: number;
  /**
   * How long one connection lasts. Reconnecting signs the caller in again, so
   * this bounds how long a stream outlives a session.
   */
  readonly lifetimeMs?: number;
}

/**
 * `GET /changes`: server-sent events that say only that something may have
 * changed. The page reads it again through the ordinary routes, so who sees
 * what is decided there, and whatever was missed is covered by comparing one
 * value. Call this inside the scoped plugin of `registerOrganizationRoutes`.
 */
export function registerChangeStream(
  scope: FastifyInstance,
  {
    inbox,
    intervalMs = 3000,
    lifetimeMs = 60_000,
  }: { readonly inbox: InboxService } & ChangeStreamTiming,
): void {
  // The raw value counts events of a shared table. Keyed per process: after a
  // restart a client reads once more than it had to.
  const key = randomBytes(32);
  const open = new Set<AbortController>();
  const byUser = new Map<string, Set<AbortController>>();

  // Or closing the server would wait for every stream to run out.
  scope.addHook('preClose', (done) => {
    for (const stream of open) stream.abort();
    done();
  });

  scope.get('/changes', async (request, reply) => {
    const context = contextOf(request);
    const versionOf = (state: string) =>
      createHmac('sha256', key)
        .update(`${context.organizationId}:${context.userId}:${state}`)
        .digest('base64url')
        .slice(0, 22);
    // Listen first: a caller who leaves during the query says so only once.
    const response = reply.raw;
    const closed = new AbortController();
    response.on('close', () => closed.abort());
    if (response.destroyed) closed.abort();
    let sent = versionOf(asMember(await inbox.version(context)));

    reply.hijack();
    open.add(closed);
    const own = byUser.get(context.userId) ?? new Set<AbortController>();
    byUser.set(context.userId, own.add(closed));
    // The oldest gives way, and its tab connects again.
    if (own.size > streamsPerUser) {
      const [oldest] = own;
      oldest?.abort();
      own.delete(oldest!);
    }

    response.writeHead(200, {
      ...(reply.getHeaders() as OutgoingHttpHeaders),
      'content-type': 'text/event-stream; charset=utf-8',
      // `no-transform` keeps the web server's compression from holding it back.
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    });
    response.write(`retry: 3000\nevent: version\ndata: ${sent}\n\n`);

    const ends = Date.now() + lifetimeMs;

    try {
      while (Date.now() < ends) {
        await delay(intervalMs, undefined, { signal: closed.signal });
        const state = await inbox.version(context);

        if (closed.signal.aborted) break;

        // No longer a member: the page reads itself again and shows nothing.
        // An event with no data would not reach the page.
        if (state === null) {
          response.write('event: gone\ndata: 1\n\n');
          break;
        }

        const version = versionOf(state);
        // A comment when nothing changed, so an idle connection is not cut.
        response.write(
          version === sent
            ? ': still here\n\n'
            : `event: version\ndata: ${version}\n\n`,
        );
        sent = version;
      }
    } catch (error) {
      if (!closed.signal.aborted) {
        request.log.error({ err: error }, 'Change stream failed');
      }
    } finally {
      open.delete(closed);
      own.delete(closed);
      if (own.size === 0) byUser.delete(context.userId);
      response.end();
    }
  });
}
