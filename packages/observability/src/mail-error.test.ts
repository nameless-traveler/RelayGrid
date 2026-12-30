import { describe, expect, it } from 'vitest';

import { MailError } from './mail-error.js';

describe('MailError.nothingSent', () => {
  it.each([
    [
      'the server refused it',
      { code: 'EMESSAGE', command: 'DATA', responseCode: 554 },
    ],
    ['the login was refused', { code: 'EAUTH', responseCode: 535 }],
    [
      'the connection was refused',
      { code: 'ESOCKET', command: 'CONN', syscall: 'connect' },
    ],
    [
      'the server’s name is unknown',
      { code: 'EDNS', command: 'CONN', syscall: 'getaddrinfo' },
    ],
  ])('is certain when %s', (_case, cause) => {
    expect(new MailError(cause).nothingSent).toBe(true);
  });

  // As nodemailer reports each, also after the message has gone.
  it.each([
    ['it timed out', { code: 'ETIMEDOUT', command: 'CONN' }],
    ['the connection dropped', { code: 'ECONNECTION', command: 'CONN' }],
    [
      'the socket failed',
      { code: 'ESOCKET', command: 'CONN', syscall: 'read' },
    ],
    ['nothing is known', new Error('refused')],
  ])('is not when %s', (_case, cause) => {
    expect(new MailError(cause).nothingSent).toBe(false);
  });
});
