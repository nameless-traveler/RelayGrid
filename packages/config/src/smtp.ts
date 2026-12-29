import { z } from 'zod';

const optionalText = z
  .string()
  .optional()
  .transform((value) => (value === '' ? undefined : value));

/** The mail settings the API and the worker share. */
export const smtpSettings = {
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535),
  // Both or neither.
  SMTP_USER: optionalText,
  SMTP_PASSWORD: optionalText,
};

export interface SmtpSettings {
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_USER?: string | undefined;
  SMTP_PASSWORD?: string | undefined;
  NODE_ENV: 'development' | 'test' | 'production';
}

/** Refuses half a login, which would send nothing and say little about why. */
export function checkSmtpLogin(
  {
    SMTP_USER,
    SMTP_PASSWORD,
  }: Pick<SmtpSettings, 'SMTP_USER' | 'SMTP_PASSWORD'>,
  context: z.RefinementCtx,
): void {
  if (Boolean(SMTP_USER) === Boolean(SMTP_PASSWORD)) return;

  const [missing, set] = SMTP_USER
    ? ['SMTP_PASSWORD', 'SMTP_USER']
    : ['SMTP_USER', 'SMTP_PASSWORD'];

  context.addIssue({
    code: 'custom',
    path: [missing!],
    message: `is required when ${set} is set`,
  });
}

/**
 * How to reach the mail server. Port 465 speaks TLS from the start. Elsewhere
 * the connection must be upgraded before anything is sent when there is a
 * password to protect, and always in production, where sign-in links travel
 * over it. Only local development, without a login, may stay in the clear.
 */
export function smtpConnection({
  SMTP_HOST,
  SMTP_PORT,
  SMTP_USER,
  SMTP_PASSWORD,
  NODE_ENV,
}: SmtpSettings) {
  const secure = SMTP_PORT === 465;

  return {
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure,
    requireTLS:
      !secure && (NODE_ENV === 'production' || SMTP_USER !== undefined),
    ...(SMTP_USER !== undefined &&
      SMTP_PASSWORD !== undefined && {
        auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
      }),
    // A server that does not answer must not hold a request or the queue.
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10_000,
  };
}

export type SmtpConnection = ReturnType<typeof smtpConnection>;
