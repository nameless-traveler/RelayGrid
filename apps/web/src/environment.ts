import { parseEnvironment, type EnvironmentValues } from '@relaygrid/config';
import { z } from 'zod';

const httpUrl = z
  .string()
  .url()
  .refine((value) => /^https?:\/\//i.test(value), {
    message: 'must start with http:// or https://',
  });

const webConfigurationSchema = z.object({
  // Server-only on purpose (no NEXT_PUBLIC_ prefix): the browser never learns
  // where the API listens, it only talks to the web origin. Read when the app is
  // built, because Next.js bakes the rewrites in then (ADR 0009).
  // http or https only: `new URL()` also accepts `localhost:4000` (scheme
  // "localhost:") and `ftp://…`, which Next.js would reject later with a message
  // that does not name this variable.
  API_INTERNAL_URL: httpUrl,
  // Where the browser sends files, for the Content-Security-Policy. Without it
  // uploads are blocked; a value that is not a web address stops the start.
  STORAGE_ORIGIN: z.union([z.literal(''), httpUrl]).optional(),
});

export type WebConfiguration = z.infer<typeof webConfigurationSchema>;

export function loadWebConfiguration(
  environment: EnvironmentValues,
): WebConfiguration {
  return parseEnvironment(webConfigurationSchema, environment);
}
