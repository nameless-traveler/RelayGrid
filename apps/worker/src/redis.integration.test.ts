import { once } from 'node:events';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  checkRedis,
  createRedisConnection,
  type RedisConnection,
} from './redis.js';

// Needs the local Redis service (`pnpm services:up`). REDIS_URL defaults to
// the Docker Compose Redis, like DATABASE_URL does for the database tests.
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

// Nothing listens on port 1, so connecting is refused immediately.
const unreachableUrl = 'redis://127.0.0.1:1';

async function untilReady(connection: RedisConnection): Promise<void> {
  if (connection.client.status !== 'ready') {
    await once(connection.client, 'ready');
  }
}

describe('Redis connection', () => {
  const open = new Set<RedisConnection>();

  function connect(url: string, onError = vi.fn()): RedisConnection {
    const connection = createRedisConnection(url, { onError });

    open.add(connection);

    return connection;
  }

  afterEach(async () => {
    await Promise.all([...open].map((connection) => connection.close()));
    open.clear();
  });

  it('answers the readiness check once the connection is ready', async () => {
    const connection = connect(redisUrl);

    await untilReady(connection);

    await expect(checkRedis(connection)).resolves.toBeUndefined();
  });

  it('can run ordinary commands on the shared connection', async () => {
    const connection = connect(redisUrl);
    const key = `relaygrid:test:${crypto.randomUUID()}`;

    await untilReady(connection);
    await connection.client.set(key, 'value', 'EX', 30);

    await expect(connection.client.get(key)).resolves.toBe('value');
    await connection.client.del(key);
  });

  it('reports not ready, and reports the error, when Redis is unreachable', async () => {
    const onError = vi.fn();
    const connection = connect(unreachableUrl, onError);

    await once(connection.client, 'error');

    expect(onError).toHaveBeenCalled();
    await expect(checkRedis(connection)).rejects.toThrow(
      /Redis connection is (connecting|reconnecting|close)/,
    );
  });

  it('closes a ready connection cleanly', async () => {
    const connection = connect(redisUrl);

    await untilReady(connection);
    await connection.close();

    expect(connection.client.status).toBe('end');
    await expect(checkRedis(connection)).rejects.toThrow(
      'Redis connection is end',
    );
  });

  it('closes a connection that never reached Redis without hanging', async () => {
    const connection = connect(unreachableUrl);

    await once(connection.client, 'error');
    await connection.close();

    expect(connection.client.status).toBe('end');
  });
});
