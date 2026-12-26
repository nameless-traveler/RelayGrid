import {
  checkDatabase,
  createDatabase,
  createNotificationRepository,
  createOutboxRelay,
} from '@relaygrid/db';
import { createLogger } from '@relaygrid/observability';

import { loadWorkerConfiguration } from './environment.js';
import { createReminderMailer } from './mailer.js';
import { checkRedis, createRedisConnection } from './redis.js';
import { startRelay } from './relay.js';
import { createWorkerHealthServer } from './server.js';

async function main(): Promise<void> {
  const configuration = loadWorkerConfiguration(process.env);
  const logger = createLogger({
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

  // Nothing to stop until the server is listening and the relay has started.
  let stopRelay = () => Promise.resolve();

  server.addHook('onClose', async () => {
    // The pass in hand finishes before its connections go.
    await stopRelay();
    await Promise.all([database.close(), relayDatabase.close(), redis.close()]);
  });

  await server.listen({
    host: configuration.HEALTH_HOST,
    port: configuration.HEALTH_PORT,
  });

  const relay = startRelay({
    relay: outbox,
    notifications: createNotificationRepository(database.db),
    send: createReminderMailer({
      host: configuration.SMTP_HOST,
      port: configuration.SMTP_PORT,
      from: configuration.MAIL_FROM,
      webBaseUrl: configuration.WEB_BASE_URL,
    }),
    logger,
  });
  stopRelay = () => relay.stop();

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
  createLogger({ service: 'worker' }).fatal(error, 'Worker startup failed');
  process.exitCode = 1;
});
