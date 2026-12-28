import {
  emailRequested,
  type NotificationRepository,
  type OutboxRelay,
  type PendingEvent,
  type SendReminder,
} from '@relaygrid/db';
import { notificationAudiences } from '@relaygrid/domain';
import {
  type Logger,
  SpanKind,
  type Telemetry,
} from '@relaygrid/observability';

const batchSize = 50;
const pollMilliseconds = 2000;
const pruneEveryMilliseconds = 60 * 60 * 1000;
const logAgainAfterMilliseconds = 60 * 60 * 1000;
const retryEmailAfterMilliseconds = 60 * 1000;
/** What one pass may spend sending, so other events are not kept waiting. */
const emailBudgetMilliseconds = 5000;
/** An email left for a later pass: not a failure to report. */
const deferred = new Error('Left for a later pass');

export interface RelayOptions {
  readonly relay: OutboxRelay;
  readonly notifications: NotificationRepository;
  /** Emails a reminder; without it none is sent. */
  readonly send?: SendReminder;
  readonly logger: Pick<Logger, 'error' | 'info' | 'warn'>;
  /** When each failing event was last logged; kept between passes. */
  readonly logged?: Map<number, number>;
  /** When each failed email may be tried again; kept likewise. */
  readonly retryAt?: Map<number, number>;
  /** Traces each delivery. */
  readonly telemetry?: Telemetry | undefined;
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

/**
 * Sends the emails a pass comes across. After a failure that would meet every
 * other one too, such as the mail server being down, or after its time is up,
 * the pass leaves the rest.
 */
function emailSender(
  { notifications, send, logger, retryAt = new Map() }: RelayOptions,
  stopped: () => boolean,
) {
  let serverFailed = false;
  let spent = 0;

  return async (event: PendingEvent): Promise<void> => {
    // With no way to send, there is nothing to wait for.
    if (!send) return;

    if (
      stopped() ||
      serverFailed ||
      spent >= emailBudgetMilliseconds ||
      (retryAt.get(event.id) ?? 0) > Date.now()
    ) {
      throw deferred;
    }

    const began = Date.now();

    try {
      const outcome = await notifications.remind(
        event.organizationId,
        String(event.payload['notificationId']),
        send,
      );

      if (outcome === 'expired') {
        logger.warn({ eventId: event.id }, 'Dropped an email a day overdue');
      }
    } catch (error) {
      retryAt.set(event.id, Date.now() + retryEmailAfterMilliseconds);
      serverFailed = !(error as { oneMessage?: boolean }).oneMessage;
      throw error;
    } finally {
      spent += Date.now() - began;
    }
  };
}

/** Goes once through everything pending, a batch at a time. */
export async function drainOutbox(
  options: RelayOptions,
  stopped: () => boolean = () => false,
): Promise<void> {
  const { relay, notifications, logger, logged = new Map() } = options;
  const email = emailSender(options, stopped);
  let after = 0;

  while (!stopped()) {
    const deliver = async (event: PendingEvent): Promise<void> => {
      const span = options.telemetry?.startSpan(
        `deliver ${event.type}`,
        { 'relaygrid.event_type': event.type },
        SpanKind.CONSUMER,
      );

      try {
        await (event.type === emailRequested
          ? email(event)
          : deliverEvent(notifications, event));
        span?.end();
      } catch (error) {
        // An event put off has not been tried, so it leaves no span.
        if (error !== deferred) span?.end({ failed: true });
        throw error;
      }
    };
    const batch = await relay.deliverBatch(deliver, {
      after,
      limit: batchSize,
    });

    // Left pending for the next pass; the ones behind it are not held up.
    for (const { event, error } of batch.failed) {
      const last = logged.get(event.id);

      if (error === deferred) continue;

      // It is tried again and again, which would fill the log.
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
  const retryAt = new Map<number, number>();

  const pass = async () => {
    try {
      await drainOutbox({ ...options, logged, retryAt }, () => stopped);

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
