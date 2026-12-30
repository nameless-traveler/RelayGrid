import {
  checkDatabase,
  createDatabase,
  createActivityRepository,
  createAttachmentRepository,
  createInboxRepository,
  createInvitationRepository,
  createMemberRepository,
  invitationLimits,
  createCheckpointRepository,
  createDecisionRepository,
  createDependencyRepository,
  createReadinessCheckRepository,
  createReadinessFactsRepository,
  createInitiativeRepository,
  createOrganizationRepository,
  createWorkstreamRepository,
} from '@relaygrid/db';
import { smtpConnection } from '@relaygrid/config';
import {
  createLogger,
  reportCrashes,
  startTelemetry,
  type Telemetry,
} from '@relaygrid/observability';

import { createS3Storage } from './attachments/storage.js';
import {
  createBetterAuthPort,
  magicLinkLifetimeSeconds,
} from './auth/better-auth.js';
import { createMagicLinkMailer } from './auth/mailer.js';
import { loadApiConfiguration } from './environment.js';
import { createInvitationMailer } from './invitations/mailer.js';
import { createApiServer } from './server.js';
import { stopOnSignals } from './shutdown.js';

// Outside `main`, so that a failure to start is reported too.
let telemetry: Telemetry | undefined;

async function main(): Promise<void> {
  const configuration = loadApiConfiguration(process.env);
  telemetry = startTelemetry('api');
  reportCrashes(telemetry);
  const logger = createLogger({
    telemetry,
    bindings: { environment: configuration.NODE_ENV },
    level: configuration.LOG_LEVEL,
    service: 'api',
  });
  const database = createDatabase(configuration.DATABASE_URL, {
    onPoolError: (error) => logger.error(error, 'Idle PostgreSQL client error'),
  });
  const auth = createBetterAuthPort({
    logger,
    baseURL: configuration.AUTH_BASE_URL,
    database: database.db,
    secret: configuration.AUTH_SECRET,
    sendMagicLink: createMagicLinkMailer({
      from: configuration.MAIL_FROM,
      connection: smtpConnection(configuration),
      linkLifetimeMinutes: magicLinkLifetimeSeconds / 60,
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
  const virusScanning = configuration.CLAMAV_ADDRESS !== undefined;

  if (!virusScanning) {
    logger.warn(
      'CLAMAV_ADDRESS is not set: uploaded files are not scanned for viruses.',
    );
  }

  const server = createApiServer({
    files: {
      attachments: createAttachmentRepository(database.db),
      storage,
      virusScanning,
    },
    activity: createActivityRepository(database.db),
    inbox: createInboxRepository(database.db),
    members: createMemberRepository(database.db),
    invitations: {
      invitations: createInvitationRepository(database.db),
      send: createInvitationMailer({
        from: configuration.MAIL_FROM,
        connection: smtpConnection(configuration),
        webBaseURL: configuration.WEB_BASE_URL,
        lifetimeDays: invitationLimits.lifetimeDays,
      }),
    },
    auth,
    clientIpHeader: configuration.CLIENT_IP_HEADER,
    checkpoints: createCheckpointRepository(database.db),
    dependencies: createDependencyRepository(database.db),
    checks: createReadinessCheckRepository(database.db),
    decisions: createDecisionRepository(database.db),
    summaries: createReadinessFactsRepository(database.db),
    initiatives: createInitiativeRepository(database.db),
    logger,
    telemetry,
    organizations: createOrganizationRepository(database.db),
    readinessChecks: [
      { name: 'postgres', check: () => checkDatabase(database) },
    ],
    workstreams: createWorkstreamRepository(database.db),
  });

  server.addHook('onClose', () => database.close());
  server.addHook('onClose', () => storage.close());

  stopOnSignals(server, { logger, telemetry });

  await server.listen({
    host: configuration.HOST,
    port: configuration.PORT,
  });
}

void main().catch((error: unknown) => {
  createLogger({ service: 'api', telemetry }).fatal(
    error,
    'API startup failed',
  );
  process.exitCode = 1;
});
