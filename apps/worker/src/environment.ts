import {
  checkSmtpLogin,
  parseEnvironment,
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
  ...smtpSettings,
  /** Where the web app is, for the link in a reminder. */
  WEB_BASE_URL: z
    .string()
    .url()
    // `localhost:3000` is a URL too, with `localhost:` as its scheme.
    .regex(/^https?:\/\//i, 'Use an http or https address'),
});

export type WorkerConfiguration = z.infer<typeof workerConfigurationSchema>;

export function loadWorkerConfiguration(
  environment: EnvironmentValues,
): WorkerConfiguration {
  return parseEnvironment(
    workerConfigurationSchema.superRefine(checkSmtpLogin),
    environment,
  );
}
