import { once } from 'node:events';

import { Redis } from 'ioredis';

export interface RedisConnection {
  readonly client: Redis;
  /** Closes the connection. Call once on shutdown. */
  close(): Promise<void>;
}

export interface CreateRedisConnectionOptions {
  /**
   * Called when the connection fails or drops. ioredis emits that as an
   * `error` event and keeps reconnecting by itself, so this is for logging
   * only. It is required because ioredis would otherwise print the error to
   * the console with no service or correlation fields.
   */
  onError: (error: Error) => void;
}

/**
 * Opens a connection to Redis and starts connecting in the background.
 *
 * `maxRetriesPerRequest: null` is what BullMQ requires of a connection that a
 * worker shares, so the queue code can reuse this connection without another
 * set of options. It means a command never gives up by itself: callers that
 * must not wait (the readiness check) look at `status` first or are bounded
 * by their own timeout.
 */
export function createRedisConnection(
  url: string,
  { onError }: CreateRedisConnectionOptions,
): RedisConnection {
  const client = new Redis(url, { maxRetriesPerRequest: null });

  client.on('error', onError);

  return {
    client,
    async close() {
      if (client.status === 'end') {
        return;
      }

      // Both QUIT and disconnect() return before ioredis has finished closing
      // the socket, so wait for the `end` event: once close() resolves, nothing
      // of this connection is left running.
      const ended = once(client, 'end');

      // QUIT lets pending replies finish. It is only sent when the connection
      // is ready: while Redis is unreachable it would sit in the offline queue
      // and the shutdown would hang.
      if (client.status === 'ready') {
        try {
          await client.quit();
        } catch {
          // The connection broke while quitting; drop it.
          client.disconnect();
        }
      } else {
        client.disconnect();
      }

      await ended;
    },
  };
}

/** The part of a Redis client that the readiness check needs. */
export interface RedisHealthClient {
  readonly status: string;
  ping(): Promise<string>;
}

/**
 * Resolves when Redis answers PING and rejects otherwise. Use it as a
 * readiness check; it never returns details about the connection.
 *
 * A connection that is not `ready` (still connecting, or reconnecting after a
 * failure) is reported as not ready straight away. Otherwise PING would wait
 * in ioredis' offline queue until the readiness timeout.
 */
export async function checkRedis({
  client,
}: {
  readonly client: RedisHealthClient;
}): Promise<void> {
  if (client.status !== 'ready') {
    throw new Error(`Redis connection is ${client.status}`);
  }

  const reply = await client.ping();

  if (reply !== 'PONG') {
    throw new Error('Redis did not answer PING with PONG');
  }
}
