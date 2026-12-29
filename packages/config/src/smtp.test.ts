import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { parseEnvironment } from './environment.js';
import { checkSmtpLogin, smtpConnection, smtpSettings } from './smtp.js';

const schema = z.object(smtpSettings).superRefine(checkSmtpLogin);
const server = { SMTP_HOST: 'mail.example', SMTP_PORT: '587' };
const read = (more: Record<string, string> = {}) =>
  parseEnvironment(schema, { ...server, ...more });
const connect = (
  more: Record<string, string> = {},
  NODE_ENV: 'development' | 'production' = 'development',
) => smtpConnection({ ...read(more), NODE_ENV });
const login = { SMTP_USER: 'relaygrid', SMTP_PASSWORD: 'secret' };

describe('mail settings', () => {
  it('logs in with the user and password, over TLS only', () => {
    expect(connect(login)).toMatchObject({
      host: 'mail.example',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: 'relaygrid', pass: 'secret' },
    });
  });

  it('has no login when none is set, empty values included', () => {
    for (const none of [{}, { SMTP_USER: '', SMTP_PASSWORD: '' }]) {
      const connection = connect(none);

      expect(connection).not.toHaveProperty('auth');
      // Mailpit on a developer's machine speaks no TLS.
      expect(connection.requireTLS).toBe(false);
    }
  });

  it('demands TLS in production, login or not', () => {
    expect(connect({}, 'production').requireTLS).toBe(true);
  });

  it('speaks TLS from the start on port 465', () => {
    expect(connect({ ...login, SMTP_PORT: '465' })).toMatchObject({
      secure: true,
      requireTLS: false,
    });
  });

  it.each([
    [{ SMTP_USER: 'relaygrid' }, 'SMTP_PASSWORD: is required'],
    [{ SMTP_PASSWORD: 'secret' }, 'SMTP_USER: is required'],
  ])('refuses half a login: %j', (half, message) => {
    expect(() => read(half)).toThrow(message);
  });

  it('keeps the password out of the refusal', () => {
    let message = '';

    try {
      read({ SMTP_PASSWORD: 'hunter2-password' });
    } catch (error) {
      message = String(error);
    }

    expect(message).toContain('SMTP_USER');
    expect(message).not.toContain('hunter2');
  });
});
