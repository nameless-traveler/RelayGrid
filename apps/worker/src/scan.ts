import {
  scanRequested,
  type OutboxRelay,
  type PendingEvent,
  type UploadScanRepository,
} from '@relaygrid/db';
import {
  type Logger,
  SpanKind,
  type Telemetry,
} from '@relaygrid/observability';

import { startLoop } from './loop.js';
import type { VirusScanner } from './scanner.js';
import type { UploadStore } from './storage.js';

const pollMilliseconds = 1000;
const retryAfterMilliseconds = 60 * 1000;
const logAgainAfterMilliseconds = 60 * 60 * 1000;
/** A file that failed a moment ago: not a failure to report again. */
const deferred = new Error('Left for a later pass');

export interface ScanOptions {
  readonly relay: OutboxRelay;
  readonly uploads: UploadScanRepository;
  readonly storage: Pick<UploadStore, 'read' | 'remove'>;
  readonly scanner: VirusScanner;
  readonly logger: Pick<Logger, 'error' | 'warn'>;
  /** When each failed scan may be tried again; kept between passes. */
  readonly retryAt?: Map<number, number>;
  /** When each was last logged; kept likewise. */
  readonly logged?: Map<number, number>;
  /** Traces each scan. */
  readonly telemetry?: Telemetry | undefined;
}

/**
 * Scans the file one event asks about, and publishes or refuses it. Safe to
 * repeat: a file that no longer waits is left alone.
 */
export async function scanUpload(
  { uploads, storage, scanner, logger }: ScanOptions,
  { organizationId, payload }: PendingEvent,
): Promise<void> {
  const attachmentId = String(payload['attachmentId']);
  const file = await uploads.pending(organizationId, attachmentId);

  // Removed by its uploader, or settled by an earlier try.
  if (!file) return;

  const target = [organizationId, attachmentId, file.objectKey] as const;
  /** After the record no longer points at them, so a failure only logs. */
  const removeBytes = async () => {
    try {
      await storage.remove(file.objectKey);
    } catch (error) {
      logger.error(
        { err: error, attachmentId },
        'A refused upload is still in storage',
      );
    }
  };

  if (!file.uploaderActive) {
    if (await uploads.abandon(...target)) await removeBytes();
    return;
  }

  const content = await storage.read(file.objectKey);

  if (!content) {
    logger.error(
      { attachmentId, organizationId },
      'A file waiting for its scan is not in storage',
    );
    await uploads.abandon(...target);
    return;
  }

  let verdict;

  try {
    verdict = await scanner.scan(content);
  } finally {
    content.destroy();
  }

  if (verdict === 'clean') {
    await uploads.publish(...target);
  } else if (await uploads.refuse(...target)) {
    const { uploaderMembershipId } = file;
    logger.warn(
      { attachmentId, organizationId, uploaderMembershipId },
      'The virus scan refused an upload',
    );
    await removeBytes();
  }
}

/**
 * Goes through the files waiting for a scan, one claim each. After a failure
 * the pass ends: it would likely meet the next one too. That file is then
 * passed over for a minute, so it does not hold up the others.
 */
export async function drainScans(
  options: ScanOptions,
  stopped: () => boolean = () => false,
): Promise<void> {
  const { relay, logger, retryAt = new Map(), logged = new Map() } = options;
  let after = 0;

  while (!stopped()) {
    const batch = await relay.deliverBatch(
      async (event) => {
        if ((retryAt.get(event.id) ?? 0) > Date.now()) throw deferred;

        const span = options.telemetry?.startSpan(
          'scan upload',
          { 'relaygrid.event_type': event.type },
          SpanKind.CONSUMER,
        );

        try {
          await scanUpload(options, event);
          span?.end();
        } catch (error) {
          span?.end({ failed: true });
          throw error;
        }
      },
      { after, limit: 1, only: scanRequested },
    );
    const failure = batch.failed.find(({ error }) => error !== deferred);

    if (failure) {
      const { event, error } = failure;
      retryAt.set(event.id, Date.now() + retryAfterMilliseconds);
      const last = logged.get(event.id);

      if (
        last === undefined ||
        Date.now() - last >= logAgainAfterMilliseconds
      ) {
        logged.set(event.id, Date.now());
        logger.error(
          { err: error, eventId: event.id },
          'Could not scan an upload',
        );
      }

      return;
    }

    if (batch.claimed === 0) return;
    after = batch.lastId!;
  }
}

/** Scans what waits, every second, until stopped. */
export function startScans(options: ScanOptions): { stop(): Promise<void> } {
  const retryAt = new Map<number, number>();
  const logged = new Map<number, number>();

  return startLoop(async (stopped) => {
    try {
      await drainScans({ ...options, retryAt, logged }, stopped);
    } catch (error) {
      options.logger.error({ err: error }, 'Scan pass failed');
    }
  }, pollMilliseconds);
}
