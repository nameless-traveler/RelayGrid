import { parseEnvironment, type EnvironmentValues } from '@relaygrid/config';
import { z } from 'zod';

const logLevelSchema = z.enum([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
]);

const apiConfigurationSchema = z.object({
  AUTH_BASE_URL: z.string().url(),
  AUTH_SECRET: z.string().min(32),
  DATABASE_URL: z.string().url(),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: logLevelSchema.default('info'),
  MAIL_FROM: z.string().min(1),
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  REDIS_URL: z.string().url(),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535),
  WEB_BASE_URL: z.string().url(),
});

export type ApiConfiguration = z.infer<typeof apiConfigurationSchema>;

export function loadApiConfiguration(
  environment: EnvironmentValues,
): ApiConfiguration {
  return parseEnvironment(apiConfigurationSchema, environment);
}
