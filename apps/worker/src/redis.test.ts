import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  checkRedis,
  createRedisConnection,
  type RedisHealthClient,
} from './redis.js';

// The real behaviour against a Redis server is covered by
// redis.integration.test.ts. These tests pin the decisions around it: which
// options are used and what happens in each connection state.
const fake = vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');

  class FakeRedis extends EventEmitter {
    static instances: FakeRedis[] = [];

    status = 'connecting';
    // Like ioredis, neither call finishes closing at once: `end` follows.
    quit = vi.fn(() => {
      queueMicrotask(() => this.emit('end'));
      return Promise.resolve('OK');
    });
    disconnect = vi.fn(() => {
      queueMicrotask(() => this.emit('end'));
    });

    constructor(
      public url: string,
      public options: unknown,
    ) {
      super();
      FakeRedis.instances.push(this);
    }
  }

  return FakeRedis;
});

vi.mock('ioredis', async () => ({ Redis: await fake }));

async function latestClient() {
  const client = (await fake).instances.at(-1);

  if (!client) {
    throw new Error('No Redis client was created');
  }

  return client;
}

describe('createRedisConnection', () => {
  beforeEach(async () => {
    (await fake).instances.length = 0;
  });

  it('connects to the given URL without a per-command retry limit', async () => {
    createRedisConnection('redis://cache.internal:6379', {
      onError: vi.fn(),
    });

    expect((await latestClient()).url).toBe('redis://cache.internal:6379');
    expect((await latestClient()).options).toEqual({
      maxRetriesPerRequest: null,
    });
  });

  it('reports connection errors to the caller instead of the console', async () => {
    const onError = vi.fn();
    createRedisConnection('redis://cache.internal:6379', { onError });
    const error = new Error('connect ECONNREFUSED');

    (await latestClient()).emit('error', error);

    expect(onError).toHaveBeenCalledWith(error);
  });

  it('quits a ready connection so pending replies finish', async () => {
    const connection = createRedisConnection('redis://localhost:6379', {
      onError: vi.fn(),
    });
    const client = await latestClient();
    client.status = 'ready';

    await connection.close();

    expect(client.quit).toHaveBeenCalledOnce();
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('drops the connection when QUIT fails', async () => {
    const connection = createRedisConnection('redis://localhost:6379', {
      onError: vi.fn(),
    });
    const client = await latestClient();
    client.status = 'ready';
    client.quit.mockRejectedValueOnce(new Error('Connection is closed'));

    await expect(connection.close()).resolves.toBeUndefined();

    expect(client.disconnect).toHaveBeenCalledOnce();
  });

  it.each(['connecting', 'reconnecting', 'close'])(
    'disconnects without QUIT while the connection is %s',
    async (status) => {
      const connection = createRedisConnection('redis://localhost:6379', {
        onError: vi.fn(),
      });
      const client = await latestClient();
      client.status = status;

      await connection.close();

      // QUIT would wait in the offline queue and hang the shutdown.
      expect(client.quit).not.toHaveBeenCalled();
      expect(client.disconnect).toHaveBeenCalledOnce();
    },
  );

  it('waits for the connection to end before it resolves', async () => {
    const connection = createRedisConnection('redis://localhost:6379', {
      onError: vi.fn(),
    });
    const client = await latestClient();
    // Stay open until the test lets go, so a premature resolve shows.
    client.disconnect.mockImplementationOnce(() => undefined);
    let closed = false;

    const closing = connection.close().then(() => {
      closed = true;
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(closed).toBe(false);

    client.emit('end');
    await closing;

    expect(closed).toBe(true);
  });

  it('does nothing when the connection has already ended', async () => {
    const connection = createRedisConnection('redis://localhost:6379', {
      onError: vi.fn(),
    });
    const client = await latestClient();
    client.status = 'end';

    await connection.close();

    expect(client.quit).not.toHaveBeenCalled();
    expect(client.disconnect).not.toHaveBeenCalled();
  });
});

describe('checkRedis', () => {
  function clientWith(
    status: string,
    ping: () => Promise<string>,
  ): RedisHealthClient {
    return { status, ping };
  }

  it('resolves when a ready connection answers PONG', async () => {
    const ping = vi.fn(() => Promise.resolve('PONG'));

    await expect(
      checkRedis({ client: clientWith('ready', ping) }),
    ).resolves.toBeUndefined();
    expect(ping).toHaveBeenCalledOnce();
  });

  it.each(['wait', 'connecting', 'connect', 'reconnecting', 'close', 'end'])(
    'rejects without sending PING while the connection is %s',
    async (status) => {
      const ping = vi.fn(() => Promise.resolve('PONG'));

      await expect(
        checkRedis({ client: clientWith(status, ping) }),
      ).rejects.toThrow(`Redis connection is ${status}`);
      expect(ping).not.toHaveBeenCalled();
    },
  );

  it('rejects when the reply is not PONG', async () => {
    await expect(
      checkRedis({
        client: clientWith('ready', () => Promise.resolve('LOADING')),
      }),
    ).rejects.toThrow('PONG');
  });

  it('passes on a failed PING', async () => {
    await expect(
      checkRedis({
        client: clientWith('ready', () =>
          Promise.reject(new Error('Connection is closed.')),
        ),
      }),
    ).rejects.toThrow('Connection is closed.');
  });
});
