import type {
  NotificationRepository,
  OutboxRelay,
  PendingEvent,
} from '@relaygrid/db';
import { notificationAudiences } from '@relaygrid/domain';
import type { Logger } from '@relaygrid/observability';

const batchSize = 50;
const pollMilliseconds = 2000;
const pruneEveryMilliseconds = 60 * 60 * 1000;
const logAgainAfterMilliseconds = 60 * 60 * 1000;

export interface RelayOptions {
  readonly relay: OutboxRelay;
  readonly notifications: NotificationRepository;
  readonly logger: Pick<Logger, 'error' | 'info'>;
  /** When each failing event was last logged; kept between passes. */
  readonly logged?: Map<number, number>;
}

/** Turns one event into the notifications it calls for. Safe to repeat. */
export async function deliverEvent(
  notifications: NotificationRepository,
  event: PendingEvent,
): Promise<void> {
  const audiences = notificationAudiences(event.type, event.payload);

  if (audiences.length > 0) {
    await notifications.notify(event, audiences);
  }
}

/** Goes once through everything pending, a batch at a time. */
export async function drainOutbox(
  { relay, notifications, logger, logged = new Map() }: RelayOptions,
  stopped: () => boolean = () => false,
): Promise<void> {
  let after = 0;

  while (!stopped()) {
    const batch = await relay.deliverBatch(
      (event) => deliverEvent(notifications, event),
      { after, limit: batchSize },
    );

    // Left pending for the next pass; the ones behind it are not held up.
    for (const { event, error } of batch.failed) {
      const last = logged.get(event.id);

      // It is tried on every pass, which would fill the log.
      if (last !== undefined && Date.now() - last < logAgainAfterMilliseconds) {
        continue;
      }

      logged.set(event.id, Date.now());
      logger.error(
        { err: error, eventId: event.id, eventType: event.type },
        'Could not deliver an event',
      );
    }

    if (batch.claimed < batchSize) return;
    after = batch.lastId!;
  }
}

/**
 * Drains the outbox every few seconds and deletes old events once an hour,
 * until stopped. A failure is logged and tried again.
 */
export function startRelay(options: RelayOptions): { stop(): Promise<void> } {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let prunedAt = 0;
  let running = Promise.resolve();
  const logged = new Map<number, number>();

  const pass = async () => {
    try {
      await drainOutbox({ ...options, logged }, () => stopped);

      if (Date.now() - prunedAt >= pruneEveryMilliseconds) {
        const deleted = await options.relay.prune();
        prunedAt = Date.now();

        if (deleted > 0) {
          options.logger.info({ deleted }, 'Deleted old outbox events');
        }
      }
    } catch (error) {
      options.logger.error({ err: error }, 'Outbox relay pass failed');
    }

    // Only after a pass ends, so passes never overlap.
    if (!stopped) {
      timer = setTimeout(() => {
        running = pass();
      }, pollMilliseconds);
    }
  };

  running = pass();

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
