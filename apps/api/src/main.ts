import {
  checkDatabase,
  createDatabase,
  createActivityRepository,
  createAttachmentRepository,
  createInboxRepository,
  createCheckpointRepository,
  createDecisionRepository,
  createDependencyRepository,
  createReadinessCheckRepository,
  createReadinessFactsRepository,
  createInitiativeRepository,
  createOrganizationRepository,
  createWorkstreamRepository,
} from '@relaygrid/db';
import { createLogger } from '@relaygrid/observability';

import { createS3Storage } from './attachments/storage.js';
import {
  createBetterAuthPort,
  magicLinkLifetimeSeconds,
} from './auth/better-auth.js';
import { createMagicLinkMailer } from './auth/mailer.js';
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
  const auth = createBetterAuthPort({
    baseURL: configuration.AUTH_BASE_URL,
    database: database.db,
    secret: configuration.AUTH_SECRET,
    sendMagicLink: createMagicLinkMailer({
      from: configuration.MAIL_FROM,
      host: configuration.SMTP_HOST,
      linkLifetimeMinutes: magicLinkLifetimeSeconds / 60,
      port: configuration.SMTP_PORT,
    }),
    webBaseURL: configuration.WEB_BASE_URL,
  });
  const storage = createS3Storage({
    endpoint: configuration.S3_ENDPOINT,
    region: configuration.S3_REGION,
    bucket: configuration.S3_BUCKET,
    accessKeyId: configuration.S3_ACCESS_KEY_ID,
    secretAccessKey: configuration.S3_SECRET_ACCESS_KEY,
  });
  const server = createApiServer({
    files: {
      attachments: createAttachmentRepository(database.db),
      storage,
    },
    activity: createActivityRepository(database.db),
    inbox: createInboxRepository(database.db),
    auth,
    checkpoints: createCheckpointRepository(database.db),
    dependencies: createDependencyRepository(database.db),
    checks: createReadinessCheckRepository(database.db),
    decisions: createDecisionRepository(database.db),
    summaries: createReadinessFactsRepository(database.db),
    initiatives: createInitiativeRepository(database.db),
    logger,
    organizations: createOrganizationRepository(database.db),
    readinessChecks: [
      { name: 'postgres', check: () => checkDatabase(database) },
    ],
    workstreams: createWorkstreamRepository(database.db),
  });

  server.addHook('onClose', () => database.close());
  server.addHook('onClose', () => storage.close());

  await server.listen({
    host: configuration.HOST,
    port: configuration.PORT,
  });
}

void main().catch((error: unknown) => {
  createLogger({ service: 'api' }).fatal(error, 'API startup failed');
  process.exitCode = 1;
});
