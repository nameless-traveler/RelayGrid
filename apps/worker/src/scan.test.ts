import { Readable } from 'node:stream';

import type { OutboxRelay, PendingEvent, PendingScan } from '@relaygrid/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  drainScans,
  scanUpload,
  startScans,
  type ScanOptions,
} from './scan.js';

const event = (id: number): PendingEvent => ({
  id,
  organizationId: 'o',
  actorUserId: 'u',
  type: 'attachment.submitted',
  payload: { attachmentId: `a${id}` },
});

/** A relay holding these events until a handler finishes each. */
function fakeRelay(...pending: PendingEvent[]) {
  const left = [...pending];
  const deliverBatch = vi.fn<OutboxRelay['deliverBatch']>(
    async (handle, { after }) => {
      const next = left.find(({ id }) => id > after);

      if (!next) return { claimed: 0, failed: [] };

      try {
        await handle(next);
        left.splice(left.indexOf(next), 1);
      } catch (error) {
        return {
          claimed: 1,
          lastId: next.id,
          failed: [{ event: next, error }],
        };
      }

      return { claimed: 1, lastId: next.id, failed: [] };
    },
  );

  return { deliverBatch, check: vi.fn(), prune: vi.fn(), left };
}

function setup({
  verdict = 'clean' as 'clean' | 'infected',
  uploaderActive = true,
  relay = fakeRelay(event(1)),
} = {}) {
  const content = Readable.from(['x']);
  const uploads = {
    pending: vi.fn(() =>
      Promise.resolve<PendingScan | null>({
        objectKey: 'files/k',
        uploaderMembershipId: 'm',
        uploaderActive,
      }),
    ),
    publish: vi.fn(() => Promise.resolve(true)),
    refuse: vi.fn(() => Promise.resolve(true)),
    abandon: vi.fn(() => Promise.resolve(true)),
  };
  const storage = {
    read: vi.fn(() => Promise.resolve<Readable | null>(content)),
    remove: vi.fn(() => Promise.resolve()),
  };
  const scanner = { scan: vi.fn(() => Promise.resolve(verdict)) };
  const logger = { error: vi.fn(), warn: vi.fn() };
  const options = {
    relay,
    uploads,
    storage,
    scanner,
    logger,
  } satisfies ScanOptions;

  return { options, relay, uploads, storage, scanner, logger, content };
}

const target = ['o', 'a1', 'files/k'];

describe('scanUpload', () => {
  it('publishes a clean file and keeps its bytes', async () => {
    const { options, uploads, storage, content } = setup();

    await scanUpload(options, event(1));

    expect(uploads.publish).toHaveBeenCalledWith(...target);
    expect(uploads.refuse).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
    expect(content.destroyed).toBe(true);
  });

  it('refuses an infected file, then removes its bytes', async () => {
    const { options, uploads, storage, logger } = setup({
      verdict: 'infected',
    });

    await scanUpload(options, event(1));

    expect(uploads.refuse).toHaveBeenCalledWith(...target);
    expect(uploads.publish).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledWith('files/k');
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      { attachmentId: 'a1', organizationId: 'o', uploaderMembershipId: 'm' },
      'The virus scan refused an upload',
    );
  });

  it('removes nothing when the record was taken meanwhile', async () => {
    const { options, uploads, storage } = setup({ verdict: 'infected' });
    uploads.refuse.mockResolvedValue(false);

    await scanUpload(options, event(1));

    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('only logs bytes it cannot remove, the file being refused already', async () => {
    const { options, storage, logger } = setup({ verdict: 'infected' });
    storage.remove.mockRejectedValue(new Error('down'));

    await expect(scanUpload(options, event(1))).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('does nothing for a file that no longer waits', async () => {
    const { options, uploads, storage } = setup();
    uploads.pending.mockResolvedValue(null);

    await scanUpload(options, event(1));

    expect(storage.read).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'does not scan for an uploader who has left (record still there: %s)',
    async (there) => {
      const { options, uploads, storage, scanner } = setup({
        uploaderActive: false,
      });
      uploads.abandon.mockResolvedValue(there);

      await scanUpload(options, event(1));

      expect(uploads.abandon).toHaveBeenCalledWith(...target);
      expect(scanner.scan).not.toHaveBeenCalled();
      expect(storage.remove).toHaveBeenCalledTimes(there ? 1 : 0);
    },
  );

  it('gives up on a record whose copy is gone', async () => {
    const { options, uploads, storage, logger } = setup();
    storage.read.mockResolvedValue(null);

    await scanUpload(options, event(1));

    expect(uploads.abandon).toHaveBeenCalledWith(...target);
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('lets go of the file when the scan fails, and settles nothing', async () => {
    const { options, uploads, scanner, content } = setup();
    scanner.scan.mockRejectedValue(new Error('down'));

    await expect(scanUpload(options, event(1))).rejects.toThrow('down');

    expect(content.destroyed).toBe(true);
    expect(uploads.publish).not.toHaveBeenCalled();
    expect(uploads.refuse).not.toHaveBeenCalled();
  });
});

describe('drainScans', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('takes one file at a time, of its own kind only', async () => {
    const { options, relay, scanner } = setup({
      relay: fakeRelay(event(1), event(2)),
    });

    await drainScans(options);

    expect(scanner.scan).toHaveBeenCalledTimes(2);
    expect(relay.left).toEqual([]);
    expect(relay.deliverBatch.mock.calls.map(([, asked]) => asked)).toEqual(
      [0, 1, 2].map((after) => ({
        after,
        limit: 1,
        only: 'attachment.submitted',
      })),
    );
  });

  it('ends the pass at a failure, then goes past that file for a minute', async () => {
    vi.useFakeTimers();
    const { options, scanner, logger, relay } = setup({
      relay: fakeRelay(event(1), event(2)),
    });
    scanner.scan.mockRejectedValueOnce(new Error('down'));
    const kept = {
      ...options,
      retryAt: new Map<number, number>(),
      logged: new Map<number, number>(),
    };

    await drainScans(kept);
    expect(scanner.scan).toHaveBeenCalledTimes(1);

    // The next pass leaves the first and reaches the second.
    await drainScans(kept);
    expect(scanner.scan).toHaveBeenCalledTimes(2);
    expect(relay.left.map(({ id }) => id)).toEqual([1]);

    vi.advanceTimersByTime(60_000);
    scanner.scan.mockRejectedValueOnce(new Error('down'));
    await drainScans(kept);
    expect(scanner.scan).toHaveBeenCalledTimes(3);
    // Failed again, within the hour: not logged again.
    expect(logger.error).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60 * 60_000);
    scanner.scan.mockRejectedValueOnce(new Error('down'));
    await drainScans(kept);
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('takes nothing once stopped', async () => {
    const { options, relay } = setup();

    await drainScans(options, () => true);

    expect(relay.deliverBatch).not.toHaveBeenCalled();
  });

  it('traces each scan and how it ended', async () => {
    const end = vi.fn();
    const startSpan = vi.fn(() => ({ end }));
    const { options, scanner } = setup({
      relay: fakeRelay(event(1), event(2)),
    });
    scanner.scan
      .mockResolvedValueOnce('clean')
      .mockRejectedValueOnce(new Error('down'));

    await drainScans({
      ...options,
      telemetry: { startSpan } as unknown as NonNullable<
        ScanOptions['telemetry']
      >,
    });

    expect(end.mock.calls).toEqual([[], [{ failed: true }]]);
  });
});

describe('startScans', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('looks again every second, also after a failed pass, until stopped', async () => {
    vi.useFakeTimers();
    const { options, relay, logger } = setup({ relay: fakeRelay() });
    relay.deliverBatch.mockRejectedValueOnce(new Error('database down'));

    const loop = startScans(options);
    await vi.advanceTimersByTimeAsync(1000);
    await loop.stop();
    await vi.advanceTimersByTimeAsync(5000);

    expect(relay.deliverBatch).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'Scan pass failed',
    );
  });
});
