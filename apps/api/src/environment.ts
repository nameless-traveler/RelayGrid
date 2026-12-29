import {
  checkSmtpLogin,
  parseEnvironment,
  smtpSettings,
  type EnvironmentValues,
} from '@relaygrid/config';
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

/** A header's name, or empty. */
const headerNameSchema = z
  .string()
  .regex(/^[a-z0-9-]*$/i, 'Use the name of a header, such as x-forwarded-for')
  .transform((value) => value.toLowerCase() || undefined);

const apiConfigurationSchema = z.object({
  AUTH_BASE_URL: z.string().url(),
  AUTH_SECRET: z.string().min(32),
  // Where the front proxy puts the client's address, for the sign-in limit.
  CLIENT_IP_HEADER: headerNameSchema.optional(),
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
  ...smtpSettings,
  WEB_BASE_URL: z.string().url(),
});

/** Safeguards production does not run without, and what each is for. */
const requiredInProduction = {
  CLAMAV_ADDRESS: 'where every upload is scanned',
  CLIENT_IP_HEADER: 'where the sign-in limit counts each client',
} as const;

const apiEnvironmentSchema = apiConfigurationSchema.superRefine(
  (configuration, context) => {
    checkSmtpLogin(configuration, context);

    if (configuration.NODE_ENV !== 'production') return;

    for (const [name, why] of Object.entries(requiredInProduction)) {
      if (!configuration[name as keyof typeof requiredInProduction]) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: `is required in production, ${why}`,
        });
      }
    }
  },
);

export type ApiConfiguration = z.infer<typeof apiConfigurationSchema>;

export function loadApiConfiguration(
  environment: EnvironmentValues,
): ApiConfiguration {
  return parseEnvironment(apiEnvironmentSchema, environment);
}
