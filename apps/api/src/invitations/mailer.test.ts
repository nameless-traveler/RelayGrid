import { MailError } from '@relaygrid/observability';
import { describe, expect, it, vi } from 'vitest';

import { createInvitationMailer } from './mailer.js';

const options = {
  connection: {
    host: 'localhost',
    port: 1025,
    secure: false,
    requireTLS: false,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10_000,
  },
  from: 'Relaygrid <no-reply@relaygrid.local>',
  webBaseURL: 'https://app.example.com',
  lifetimeDays: 7,
};

const message = {
  email: 'new@example.com',
  token: 'a'.repeat(43),
  organizationName: 'Docks <b>& Co</b>',
  role: 'viewer',
} as const;

describe('the invitation email', () => {
  it('links to the accept page with the token in the query, naming the organization and role only', async () => {
    const sendMail = vi.fn(() => Promise.resolve());

    await createInvitationMailer(options, { sendMail })(message);

    expect(sendMail).toHaveBeenCalledOnce();
    const [sent] = sendMail.mock.calls[0] as unknown as [
      { to: string; subject: string; text: string; html: string },
    ];
    const link = `https://app.example.com/invitations/accept?token=${message.token}`;

    expect(sent.to).toBe('new@example.com');
    expect(sent.subject).toBe('Your Relaygrid invitation');
    expect(sent.text).toContain(link);
    expect(sent.text).toContain(
      '"Docks <b>& Co</b>" on Relaygrid with the role viewer',
    );
    expect(sent.text).toContain('expires in 7 days');
    expect(sent.html).toContain('Docks &lt;b&gt;&amp; Co&lt;/b&gt;');
    expect(sent.html).not.toContain('<b>');
    expect(sent.html).toContain(`href="${link}"`);
  });

  it('keeps the address out of a failure', async () => {
    const sendMail = vi.fn(() =>
      Promise.reject(new Error('550 new@example.com is unknown')),
    );
    const failed = createInvitationMailer(options, { sendMail })(message);

    await expect(failed).rejects.toBeInstanceOf(MailError);
    await expect(failed).rejects.not.toThrow(/new@example/);
  });
});
