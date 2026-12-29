import { EventEmitter } from 'node:events';
import { Agent, get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApiServer } from './server.js';
import { stopOnSignals } from './shutdown.js';

describe('stopping the API', () => {
  const agent = new Agent({ keepAlive: true });
  let server: ReturnType<typeof createApiServer>;

  async function start(requestMs: number, deadlineMs?: number) {
    const logger = createLogger({ level: 'silent', service: 'api' });
    server = createApiServer({ logger });
    let arrived = () => {};
    const inHand = new Promise<void>((resolve) => (arrived = resolve));
    const finished: string[] = [];
    server.get('/slow', async () => {
      arrived();
      await delay(requestMs);
      finished.push('request');

      return { done: true };
    });
    server.addHook('onClose', () => {
      finished.push('close');
    });
    await server.listen({ port: 0, host: '127.0.0.1' });
    const { port } = server.server.address() as AddressInfo;

    const signals = new EventEmitter();
    const exit = vi.fn();
    const flush = vi.fn(() => {
      finished.push('flush');

      return Promise.resolve();
    });
    stopOnSignals(server, {
      logger,
      telemetry: { flush },
      signals,
      exit,
      ...(deadlineMs && { deadlineMs }),
    });

    const ask = () =>
      new Promise<number | string>((resolve) => {
        get({ port, path: '/slow', agent }, (response) => {
          response.resume();
          response.on('end', () => resolve(response.statusCode!));
        }).on('error', (error: NodeJS.ErrnoException) => resolve(error.code!));
      });

    return { signals, exit, ask, inHand, finished };
  }

  afterEach(async () => {
    agent.destroy();
    await server?.close();
  });

  it.each(['SIGTERM', 'SIGINT'])(
    'answers the request in hand on %s, then closes and reports',
    async (signal) => {
      const { signals, exit, ask, inHand, finished } = await start(300);
      const answer = ask();
      await inHand;

      signals.emit(signal);

      await expect(answer).resolves.toBe(200);
      // Well within the keep-alive time, which would otherwise hold it open.
      await vi.waitFor(
        () => expect(finished).toEqual(['request', 'close', 'flush']),
        { timeout: 2000 },
      );
      expect(exit).not.toHaveBeenCalled();
      await expect(ask()).resolves.toBe('ECONNREFUSED');
    },
  );

  it('gives up on a request that outlasts the deadline', async () => {
    const { signals, exit, ask, inHand } = await start(600, 100);
    const answer = ask();
    await inHand;

    signals.emit('SIGTERM');

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    await answer;
  });

  it('exits with a failure when closing fails', async () => {
    const signals = new EventEmitter();
    const exit = vi.fn();
    const broken = {
      close: () => Promise.reject(new Error('stuck')),
      server: { closeIdleConnections: () => {} },
    };
    stopOnSignals(broken as unknown as Parameters<typeof stopOnSignals>[0], {
      logger: createLogger({ level: 'silent', service: 'api' }),
      telemetry: { flush: () => Promise.resolve() },
      signals,
      exit,
    });

    signals.emit('SIGTERM');

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
  });
});
