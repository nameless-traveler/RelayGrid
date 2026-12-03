import { createTransport, type Transporter } from 'nodemailer';

import type { SendMagicLink } from './port.js';

export interface MailerOptions {
  host: string;
  port: number;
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
 * one-time token, so it is never logged. Credentials and TLS settings arrive
 * with the production email provider.
 */
export function createMagicLinkMailer(
  { from, host, linkLifetimeMinutes, port }: MailerOptions,
  transport: MailTransport = createTransport({
    host,
    port,
    secure: port === 465,
  }),
): SendMagicLink {
  return async ({ email, url }) => {
    const expiry = `This link works once and expires in ${linkLifetimeMinutes} minutes.`;
    const ignore =
      'If you did not ask to sign in to Relaygrid, you can ignore this email.';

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
  };
}
