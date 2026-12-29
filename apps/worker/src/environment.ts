import {
  checkSmtpLogin,
  clamavAddressSchema,
  parseEnvironment,
  s3Settings,
  smtpSettings,
  type EnvironmentValues,
} from '@relaygrid/config';
import { z } from 'zod';

const workerConfigurationSchema = z.object({
  DATABASE_URL: z.string().url(),
  HEALTH_HOST: z.string().min(1).default('0.0.0.0'),
  HEALTH_PORT: z.coerce.number().int().min(1).max(65_535).default(4001),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  MAIL_FROM: z.string().min(1),
  REDIS_URL: z.string().url(),
  /** Connects as `relaygrid_relay`, which only the outbox relay uses. */
  RELAY_DATABASE_URL: z.string().url(),
  /** The virus scanner. Set, the worker scans uploads and needs the storage. */
  CLAMAV_ADDRESS: clamavAddressSchema.optional(),
  // Needed only to scan.
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  ...smtpSettings,
  /** Where the web app is, for the link in a reminder. */
  WEB_BASE_URL: z
    .string()
    .url()
    // `localhost:3000` is a URL too, with `localhost:` as its scheme.
    .regex(/^https?:\/\//i, 'Use an http or https address'),
});

const storageSchema = z.object(s3Settings);

const workerEnvironmentSchema = workerConfigurationSchema.superRefine(
  (configuration, context) => {
    checkSmtpLogin(configuration, context);

    if (configuration.CLAMAV_ADDRESS) {
      // The API's rules for the storage apply once it is read from.
      for (const issue of storageSchema.safeParse(configuration).error
        ?.issues ?? []) {
        context.addIssue({
          code: 'custom',
          path: issue.path,
          message: 'is required to scan uploads (CLAMAV_ADDRESS is set)',
        });
      }
    } else if (configuration.NODE_ENV === 'production') {
      context.addIssue({
        code: 'custom',
        path: ['CLAMAV_ADDRESS'],
        message: 'is required in production, where every upload is scanned',
      });
    }
  },
);

export type WorkerConfiguration = z.infer<typeof workerConfigurationSchema>;

export function loadWorkerConfiguration(
  environment: EnvironmentValues,
): WorkerConfiguration {
  return parseEnvironment(workerEnvironmentSchema, environment);
}
