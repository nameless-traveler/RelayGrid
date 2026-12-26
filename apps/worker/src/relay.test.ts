import type {
  NotificationRepository,
  OutboxRelay,
  PendingEvent,
  RelayBatch,
} from '@relaygrid/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { drainOutbox, startRelay } from './relay.js';

const event = (id: number, type = 'checkpoint.updated'): PendingEvent => ({
  id,
  organizationId: 'o',
  actorUserId: null,
  type,
  payload: { checkpointId: 'c' },
});

/** A relay whose batches are these, in order, then empty. */
function fakeRelay(batches: PendingEvent[][], failing: number[] = []) {
  const asked: number[] = [];
  const relay: OutboxRelay = {
    check: () => Promise.resolve(),
    async deliverBatch(handle, { after }): Promise<RelayBatch> {
      asked.push(after);
      const events = batches.shift() ?? [];
      for (const one of events) await handle(one);
      const last = events.at(-1);

      return {
        claimed: events.length,
        ...(last ? { lastId: last.id } : {}),
        failed: events
          .filter(({ id }) => failing.includes(id))
          .map((one) => ({ event: one, error: new Error('boom') })),
      };
    },
    prune: vi.fn(() => Promise.resolve(3)),
  };

  return { relay, asked };
}

const notifications = () =>
  ({
    notify: vi.fn(() => Promise.resolve(1)),
  }) satisfies NotificationRepository;
const logger = () => ({ error: vi.fn(), info: vi.fn() });

describe('drainOutbox', () => {
  it('goes on past a full batch and notifies only for events that concern someone', async () => {
    const full = Array.from({ length: 50 }, (_, index) => event(index + 1));
    const { relay, asked } = fakeRelay(
      [full, [event(51, 'initiative.updated')]],
      [2],
    );
    const sink = notifications();
    const log = logger();

    await drainOutbox({ relay, notifications: sink, logger: log });

    expect(asked).toEqual([0, 50]);
    expect(sink.notify).toHaveBeenCalledTimes(50);
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ eventId: 2 }),
      'Could not deliver an event',
    );
  });
});

describe('a failing event', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is logged once an hour however often it is tried', async () => {
    vi.useFakeTimers();
    const { relay } = fakeRelay([[event(1)], [event(1)], [event(1)]], [1]);
    const log = logger();
    const options = {
      relay,
      notifications: notifications(),
      logger: log,
      logged: new Map<number, number>(),
    };

    await drainOutbox(options);
    await drainOutbox(options);
    expect(log.error).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60 * 60 * 1000);
    await drainOutbox(options);
    expect(log.error).toHaveBeenCalledTimes(2);
  });
});

describe('startRelay', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls again after a failed pass, prunes hourly, and stops', async () => {
    vi.useFakeTimers();
    const { relay } = fakeRelay([]);
    const deliver = vi
      .spyOn(relay, 'deliverBatch')
      .mockRejectedValueOnce(new Error('database down'));
    const log = logger();
    const running = startRelay({
      relay,
      notifications: notifications(),
      logger: log,
    });

    await vi.advanceTimersByTimeAsync(2000);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(relay.prune).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(relay.prune).toHaveBeenCalledTimes(1);

    await running.stop();
    const calls = deliver.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(deliver).toHaveBeenCalledTimes(calls);
  });
});
