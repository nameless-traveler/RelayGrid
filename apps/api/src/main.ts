import { checkDatabase, createDatabase } from '@relaygrid/db';
import { createLogger } from '@relaygrid/observability';

import { loadApiConfiguration } from './environment.js';
import { createApiServer } from './server.js';

async function main(): Promise<void> {
  const configuration = loadApiConfiguration(process.env);
  const logger = createLogger({
    bindings: { environment: configuration.NODE_ENV },
    level: configuration.LOG_LEVEL,
    service: 'api',
  });
  const database = createDatabase(configuration.DATABASE_URL, {
    onPoolError: (error) => logger.error(error, 'Idle PostgreSQL client error'),
  });
  const server = createApiServer({
    logger,
    readinessChecks: [
      { name: 'postgres', check: () => checkDatabase(database) },
    ],
  });

  server.addHook('onClose', () => database.close());

  await server.listen({
    host: configuration.HOST,
    port: configuration.PORT,
  });
}

void main().catch((error: unknown) => {
  createLogger({ service: 'api' }).fatal(error, 'API startup failed');
  process.exitCode = 1;
});
