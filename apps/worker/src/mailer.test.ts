import { smtpConnection } from '@relaygrid/config';
import { MailError } from '@relaygrid/observability';
import { describe, expect, it, vi } from 'vitest';

import { createReminderMailer } from './mailer.js';

const reminder = {
  to: 'cal@example.com',
  reason: 'assigned',
  title: 'Test <login>',
  organizationSlug: 'acme',
} as const;

function mailer() {
  const sendMail = vi.fn().mockResolvedValue(undefined);
  const send = createReminderMailer(
    {
      connection: smtpConnection({
        SMTP_HOST: 'localhost',
        SMTP_PORT: 1025,
        NODE_ENV: 'test',
      }),
      from: 'Relaygrid <no-reply@relaygrid.local>',
      webBaseUrl: 'http://localhost:3000',
    },
    { sendMail },
  );

  return { send, sendMail };
}

describe('createReminderMailer', () => {
  it('sends plain text and HTML that link to the inbox', async () => {
    const { send, sendMail } = mailer();

    await send(reminder);

    const message = sendMail.mock.calls[0]![0];
    expect(message.to).toBe('cal@example.com');
    expect(message.subject).toBe(
      'Relaygrid: A checkpoint assigned to you changed',
    );
    expect(message.text).toContain('Test <login>');
    expect(message.text).toContain(
      'http://localhost:3000/orgs/acme/notifications',
    );
    expect(message.html).toContain('Test &lt;login&gt;');
    expect(message.html).not.toContain('<login>');
  });

  it.each([
    [{ code: 'ECONNECTION', command: 'CONN' }, false],
    [{ code: 'EENVELOPE', responseCode: 553, command: 'MAIL FROM' }, false],
    [{ code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' }, false],
    [{ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' }, true],
    [{ code: 'EMESSAGE', responseCode: 554, command: 'DATA' }, true],
  ])('fails, without the address, on %o', async (cause, oneMessage) => {
    const { send, sendMail } = mailer();
    sendMail.mockRejectedValue(
      Object.assign(new Error('rejected cal@example.com'), cause, {
        rejected: ['cal@example.com'],
      }),
    );

    const error: unknown = await send(reminder).catch((thrown) => thrown);

    expect(error).toBeInstanceOf(MailError);
    expect(error).toMatchObject({ code: cause.code, oneMessage });
    const logged = JSON.stringify([error, (error as Error).stack]);
    expect(logged).not.toContain('cal@');
  });
});
