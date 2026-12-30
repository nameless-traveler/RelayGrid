import type { SmtpConnection } from '@relaygrid/config';
import { MailError } from '@relaygrid/observability';
import { createTransport, type Transporter } from 'nodemailer';

import type { SendInvitation } from './port.js';

export interface InvitationMailerOptions {
  connection: SmtpConnection;
  /** RFC 5322 sender, for example `Relaygrid <no-reply@example.com>`. */
  from: string;
  /** The web app's origin. */
  webBaseURL: string;
  lifetimeDays: number;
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
 * Sends an invitation over SMTP. It names the organization and the role, not
 * who invited: a member's details do not go to someone who is not one. The
 * token is in the query string, which logs leave out. The subject names no
 * organization, since it shows on lock screens.
 */
export function createInvitationMailer(
  { from, connection, webBaseURL, lifetimeDays }: InvitationMailerOptions,
  transport: MailTransport = createTransport(connection),
): SendInvitation {
  return async ({ email, token, organizationName, role }) => {
    const link = new URL('/invitations/accept', webBaseURL);
    link.searchParams.set('token', token);
    const offer = `You are invited to join "${organizationName}" on Relaygrid with the role ${role}.`;
    const terms = `The link works once, only for this address, and expires in ${lifetimeDays} days.`;
    const ignore = 'If you did not expect this, you can ignore this email.';

    try {
      await transport.sendMail({
        from,
        to: email,
        subject: 'Your Relaygrid invitation',
        text: [offer, '', link.href, '', terms, ignore].join('\n'),
        html: [
          `<p>${escapeHtml(offer)}</p>`,
          `<p><a href="${escapeHtml(link.href)}">Open your invitation</a></p>`,
          `<p>${terms}</p>`,
          `<p>${ignore}</p>`,
        ].join('\n'),
      });
    } catch (error) {
      // Not the library's error: it names the address.
      throw new MailError(error);
    }
  };
}
