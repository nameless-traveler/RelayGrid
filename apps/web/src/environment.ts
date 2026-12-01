import { parseEnvironment, type EnvironmentValues } from '@relaygrid/config';
import { z } from 'zod';

const webConfigurationSchema = z.object({
  NEXT_PUBLIC_API_BASE_URL: z.string().url(),
});

export type WebConfiguration = z.infer<typeof webConfigurationSchema>;

export function loadWebConfiguration(
  environment: EnvironmentValues,
): WebConfiguration {
  return parseEnvironment(webConfigurationSchema, environment);
}
