import { request as send } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { InboxService } from './port.js';
import { registerChangeStream } from './stream.js';

vi.mock('./routes.js', () => ({
  contextOf: () => ({ userId: 'u', organizationId: 'o' }),
  asMember: <Result>(result: Result) => result,
}));

describe('the change stream connections', () => {
  const server = Fastify({ forceCloseConnections: true });
  let asked = 0;
  let member = true;

  afterEach(async () => {
    await server.close();
  });

  it('stop asking when the caller leaves or is removed, and are capped', async () => {
    const version = vi.fn(async () => {
      asked += 1;
      await delay(30);
      return member ? 'same' : null;
    });
    registerChangeStream(server, {
      inbox: { version } as unknown as InboxService,
      intervalMs: 20,
      lifetimeMs: 10_000,
    });
    const origin = await server.listen({ port: 0, host: '127.0.0.1' });
    const open = () => {
      const call = send(`${origin}/changes`);
      let ended = false;
      let body = '';
      call.on('error', () => undefined);
      call.on('response', (response) => {
        response
          .on('data', (chunk: Buffer) => (body += chunk.toString()))
          .on('end', () => (ended = true));
      });
      call.end();

      return { call, ended: () => ended, body: () => body };
    };
    const askedDuring = async (milliseconds: number) => {
      const before = asked;
      await delay(milliseconds);
      return asked - before;
    };

    // Gone before the first answer.
    const early = open();
    await vi.waitFor(() => expect(asked).toBe(1));
    early.call.destroy();
    await delay(100);
    expect(await askedDuring(200)).toBe(0);

    const streams = [];
    for (let index = 0; index < 9; index += 1) {
      streams.push(open());
      await delay(60);
    }
    await vi.waitFor(() => expect(streams[0]!.ended()).toBe(true));
    expect(streams.filter((stream) => stream.ended())).toHaveLength(1);

    member = false;
    await vi.waitFor(() =>
      expect(streams.every((stream) => stream.ended())).toBe(true),
    );
    expect(await askedDuring(200)).toBe(0);

    // Only those removed are told so, not the one that made room.
    const told = streams.map((stream) =>
      stream.body().includes('event: gone\ndata: 1\n\n'),
    );
    expect(told).toEqual([false, ...Array<boolean>(8).fill(true)]);
  });
});
