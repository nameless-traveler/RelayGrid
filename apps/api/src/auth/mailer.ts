import type { SmtpConnection } from '@relaygrid/config';
import { MailError } from '@relaygrid/observability';
import { createTransport, type Transporter } from 'nodemailer';

import type { SendMagicLink } from './port.js';

export interface MailerOptions {
  connection: SmtpConnection;
  /** RFC 5322 sender, for example `Relaygrid <no-reply@example.com>`. */
  from: string;
  /** Minutes the link stays valid, shown in the message. */
  linkLifetimeMinutes: number;
}

type MailTransport = Pick<Transporter, 'sendMail'>;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Sends the sign-in link over SMTP (Mailpit locally). The message holds a
 * one-time token, so it is never logged.
 */
export function createMagicLinkMailer(
  { from, connection, linkLifetimeMinutes }: MailerOptions,
  transport: MailTransport = createTransport(connection),
): SendMagicLink {
  return async ({ email, url }) => {
    const expiry = `This link works once and expires in ${linkLifetimeMinutes} minutes.`;
    const ignore =
      'If you did not ask to sign in to Relaygrid, you can ignore this email.';

    try {
      await transport.sendMail({
        from,
        to: email,
        subject: 'Your Relaygrid sign-in link',
        text: [
          'Use this link to sign in to Relaygrid:',
          '',
          url,
          '',
          expiry,
          ignore,
        ].join('\n'),
        html: [
          '<p>Use this link to sign in to Relaygrid:</p>',
          `<p><a href="${escapeHtml(url)}">Sign in to Relaygrid</a></p>`,
          `<p>${expiry}</p>`,
          `<p>${ignore}</p>`,
        ].join('\n'),
      });
    } catch (error) {
      // Not the library's error: it names the address.
      throw new MailError(error);
    }
  };
}
