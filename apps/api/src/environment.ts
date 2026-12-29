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

/** `host:port`, or empty. */
const clamavAddressSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .regex(
        /^(\[[\da-f:]+\]|[^\s:/[\]]+):\d{1,5}$/i,
        'Use host:port, for example localhost:3310',
      ),
  ])
  .transform((value) => {
    if (value === '') return undefined;

    const colon = value.lastIndexOf(':');

    return {
      host: value.slice(0, colon).replace(/^\[|\]$/g, ''),
      port: Number(value.slice(colon + 1)),
    };
  })
  .pipe(
    z
      .object({ host: z.string(), port: z.number().int().min(1).max(65_535) })
      .optional(),
  );

const apiConfigurationSchema = z.object({
  AUTH_BASE_URL: z.string().url(),
  AUTH_SECRET: z.string().min(32),
  // The virus scanner. Unset, uploads are not scanned.
  CLAMAV_ADDRESS: clamavAddressSchema.optional(),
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

const apiEnvironmentSchema = apiConfigurationSchema.superRefine(
  ({ NODE_ENV, CLAMAV_ADDRESS }, context) => {
    if (NODE_ENV === 'production' && !CLAMAV_ADDRESS) {
      context.addIssue({
        code: 'custom',
        path: ['CLAMAV_ADDRESS'],
        message: 'is required in production, where every upload is scanned',
      });
    }
  },
);

export type ApiConfiguration = z.infer<typeof apiConfigurationSchema>;

export function loadApiConfiguration(
  environment: EnvironmentValues,
): ApiConfiguration {
  return parseEnvironment(apiEnvironmentSchema, environment);
}
