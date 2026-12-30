import {
  checkDatabase,
  createDatabase,
  createNotificationRepository,
  createOutboxRelay,
  createUploadScanRepository,
} from '@relaygrid/db';
import { smtpConnection } from '@relaygrid/config';
import {
  createLogger,
  reportCrashes,
  startTelemetry,
  type Telemetry,
} from '@relaygrid/observability';

import { loadWorkerConfiguration } from './environment.js';
import { createReminderMailer } from './mailer.js';
import { checkRedis, createRedisConnection } from './redis.js';
import { startRelay } from './relay.js';
import { startScans } from './scan.js';
import { createClamAvScanner } from './scanner.js';
import { createWorkerHealthServer } from './server.js';
import { createUploadStore } from './storage.js';

// Outside `main`, so that a failure to start is reported too.
let telemetry: Telemetry | undefined;

async function main(): Promise<void> {
  const configuration = loadWorkerConfiguration(process.env);
  telemetry = startTelemetry('worker');
  reportCrashes(telemetry);
  const logger = createLogger({
    telemetry,
    bindings: { environment: configuration.NODE_ENV },
    level: configuration.LOG_LEVEL,
    service: 'worker',
  });
  const database = createDatabase(configuration.DATABASE_URL, {
    onPoolError: (error) => logger.error(error, 'Idle PostgreSQL client error'),
  });
  const relayDatabase = createDatabase(configuration.RELAY_DATABASE_URL, {
    onPoolError: (error) => logger.error(error, 'Idle PostgreSQL client error'),
  });
  const redis = createRedisConnection(configuration.REDIS_URL, {
    onError: (error) => logger.error(error, 'Redis connection error'),
  });
  const outbox = createOutboxRelay(relayDatabase.db);
  const server = createWorkerHealthServer({
    logger,
    readinessChecks: [
      { name: 'postgres', check: () => checkDatabase(database) },
      { name: 'relay', check: () => outbox.check() },
      { name: 'redis', check: () => checkRedis(redis) },
    ],
  });

  // Nothing to stop until the server is listening and the loops have started.
  let stopRelay = () => Promise.resolve();
  let stopScans = () => Promise.resolve();
  const { CLAMAV_ADDRESS } = configuration;
  // The configuration has checked that scanning comes with the storage.
  const storage =
    CLAMAV_ADDRESS &&
    createUploadStore({
      endpoint: configuration.S3_ENDPOINT!,
      region: configuration.S3_REGION!,
      bucket: configuration.S3_BUCKET!,
      accessKeyId: configuration.S3_ACCESS_KEY_ID!,
      secretAccessKey: configuration.S3_SECRET_ACCESS_KEY!,
    });

  server.addHook('onClose', async () => {
    // The pass in hand finishes before its connections go.
    await Promise.all([stopRelay(), stopScans()]);
    if (storage) storage.close();
    await Promise.all([database.close(), relayDatabase.close(), redis.close()]);
    await telemetry?.flush();
  });

  await server.listen({
    host: configuration.HEALTH_HOST,
    port: configuration.HEALTH_PORT,
  });

  const relay = startRelay({
    relay: outbox,
    notifications: createNotificationRepository(database.db),
    send: createReminderMailer({
      connection: smtpConnection(configuration),
      from: configuration.MAIL_FROM,
      webBaseUrl: configuration.WEB_BASE_URL,
    }),
    logger,
    telemetry,
  });
  stopRelay = () => relay.stop();

  if (CLAMAV_ADDRESS && storage) {
    const scans = startScans({
      relay: outbox,
      uploads: createUploadScanRepository(database.db),
      storage,
      scanner: createClamAvScanner(CLAMAV_ADDRESS),
      logger,
      telemetry,
    });
    stopScans = () => scans.stop();
  } else {
    logger.warn(
      'CLAMAV_ADDRESS is not set: uploaded files are not scanned for viruses.',
    );
  }

  // Closing the server stops the relay and the connections, and Node then exits.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      logger.info({ signal }, 'Stopping');
      server.close().catch((error: unknown) => {
        logger.error(error, 'Could not stop cleanly');
        process.exit(1);
      });
    });
  }
}

void main().catch((error: unknown) => {
  createLogger({ service: 'worker', telemetry }).fatal(
    error,
    'Worker startup failed',
  );
  process.exitCode = 1;
});
