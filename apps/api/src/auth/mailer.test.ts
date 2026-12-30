import { inspect } from 'node:util';

import { smtpConnection } from '@relaygrid/config';
import { MailError } from '@relaygrid/observability';
import { describe, expect, it, vi } from 'vitest';

import { createMagicLinkMailer } from './mailer.js';

const options = {
  from: 'Relaygrid <no-reply@relaygrid.local>',
  connection: smtpConnection({
    SMTP_HOST: 'localhost',
    SMTP_PORT: 1025,
    NODE_ENV: 'test',
  }),
  linkLifetimeMinutes: 5,
};

describe('createMagicLinkMailer', () => {
  it('sends the link to the user with the expiry in plain text and HTML', async () => {
    const sendMail = vi.fn(() => Promise.resolve({}));
    const send = createMagicLinkMailer(options, { sendMail });

    await send({
      email: 'ada@example.com',
      url: 'http://localhost:4000/api/auth/magic-link/verify?token=abc&callbackURL=%2F',
    });

    expect(sendMail).toHaveBeenCalledTimes(1);
    const message = (
      sendMail.mock.calls as unknown as [
        {
          from: string;
          to: string;
          subject: string;
          text: string;
          html: string;
        },
      ][]
    )[0]![0];
    expect(message.from).toBe(options.from);
    expect(message.to).toBe('ada@example.com');
    expect(message.subject).toBe('Your Relaygrid sign-in link');
    expect(message.text).toContain('token=abc&callbackURL=%2F');
    expect(message.text).toContain('expires in 5 minutes');
    expect(message.html).toContain('token=abc&amp;callbackURL=%2F');
    expect(message.html).not.toContain('token=abc&callbackURL');
  });

  it('escapes markup in the link inside the HTML body', async () => {
    const sendMail = vi.fn(() => Promise.resolve({}));
    const send = createMagicLinkMailer(options, { sendMail });

    await send({
      email: 'ada@example.com',
      url: 'http://x/?q="><script>alert(1)</script>',
    });

    const { html } = (
      sendMail.mock.calls as unknown as [{ html: string }][]
    )[0]![0];
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&quot;');
  });

  it('passes a delivery failure on without the address', async () => {
    // As nodemailer reports a refused recipient.
    const refused = Object.assign(
      new Error('550 5.1.1 <ada@example.com> unknown'),
      {
        code: 'EENVELOPE',
        responseCode: 550,
        command: 'RCPT TO',
        response: '550 5.1.1 <ada@example.com> unknown',
        rejected: ['ada@example.com'],
        recipient: 'ada@example.com',
      },
    );
    const send = createMagicLinkMailer(options, {
      sendMail: vi.fn(() => Promise.reject(refused)),
    });

    const failure = await send({
      email: 'ada@example.com',
      url: 'http://x/',
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MailError);
    expect(failure).toMatchObject({ code: 'EENVELOPE', responseCode: 550 });
    expect(inspect(failure)).not.toContain('ada@example.com');
  });
});
