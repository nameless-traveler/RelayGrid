import type { EmailReminder, SendReminder } from '@relaygrid/db';
import { createTransport, type Transporter } from 'nodemailer';

export interface ReminderMailerOptions {
  host: string;
  port: number;
  /** RFC 5322 sender, for example `Relaygrid <no-reply@example.com>`. */
  from: string;
  /** The web app's origin. */
  webBaseUrl: string;
}

type MailTransport = Pick<Transporter, 'sendMail'>;

const headlines: Record<EmailReminder['reason'], string> = {
  assigned: 'A checkpoint assigned to you changed',
  owner: 'A readiness check or decision you own changed',
  blocker_finished: 'Something your checkpoint was waiting on is finished',
};

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Why a send failed, without the addresses: the library's own error carries
 * them, and this one is logged.
 */
export class MailError extends Error {
  readonly code: string | undefined;
  readonly responseCode: number | undefined;
  /** Refused at the recipient or the content: others may still go. */
  readonly oneMessage: boolean;

  constructor(cause: unknown) {
    super('The mail server did not take a reminder');
    this.name = 'MailError';
    const { code, responseCode, command } = cause as {
      code?: string;
      responseCode?: number;
      command?: string;
    };
    this.code = code;
    this.responseCode = responseCode;
    this.oneMessage = command === 'RCPT TO' || command === 'DATA';
  }
}

/**
 * Sends a reminder over SMTP (Mailpit locally), in plain text and HTML. The
 * subject names no record, since it shows on lock screens. Credentials and TLS
 * settings arrive with the production email provider.
 */
export function createReminderMailer(
  { from, host, port, webBaseUrl }: ReminderMailerOptions,
  transport: MailTransport = createTransport({
    host,
    port,
    secure: port === 465,
    // A server that does not answer must not hold up the queue for long.
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10_000,
  }),
): SendReminder {
  return async ({ to, reason, title, organizationSlug }) => {
    const headline = headlines[reason];
    const record = title ?? 'A deleted record';
    const inbox = new URL(
      `/orgs/${encodeURIComponent(organizationSlug)}/notifications`,
      webBaseUrl,
    ).href;
    const why =
      'You get this because you turned on email reminders. You can turn them off on your notifications page.';

    try {
      await transport.sendMail({
        from,
        to,
        subject: `Relaygrid: ${headline}`,
        text: [`${headline}:`, record, '', inbox, '', why].join('\n'),
        html: [
          `<p>${headline}:</p>`,
          `<p>${escapeHtml(record)}</p>`,
          `<p><a href="${escapeHtml(inbox)}">Open your notifications</a></p>`,
          `<p>${why}</p>`,
        ].join('\n'),
      });
    } catch (error) {
      throw new MailError(error);
    }
  };
}
