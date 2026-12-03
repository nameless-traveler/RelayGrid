import { checkDatabase, createDatabase } from '@relaygrid/db';
import { createLogger } from '@relaygrid/observability';

import { loadWorkerConfiguration } from './environment.js';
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
  const server = createWorkerHealthServer({
    logger,
    readinessChecks: [
      { name: 'postgres', check: () => checkDatabase(database) },
    ],
  });

  server.addHook('onClose', () => database.close());

  await server.listen({
    host: configuration.HEALTH_HOST,
    port: configuration.HEALTH_PORT,
  });
}

void main().catch((error: unknown) => {
  createLogger({ service: 'worker' }).fatal(error, 'Worker startup failed');
  process.exitCode = 1;
});
