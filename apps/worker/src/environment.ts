import { parseEnvironment, type EnvironmentValues } from '@relaygrid/config';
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
  REDIS_URL: z.string().url(),
  /** Connects as `relaygrid_relay`, which only the outbox relay uses. */
  RELAY_DATABASE_URL: z.string().url(),
});

export type WorkerConfiguration = z.infer<typeof workerConfigurationSchema>;

export function loadWorkerConfiguration(
  environment: EnvironmentValues,
): WorkerConfiguration {
  return parseEnvironment(workerConfigurationSchema, environment);
}
