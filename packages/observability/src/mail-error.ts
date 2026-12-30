/**
 * Why a send failed, without the addresses: the mail library's own error
 * carries them, and errors are logged. Throw this in its place.
 */
export class MailError extends Error {
  readonly code: string | undefined;
  readonly responseCode: number | undefined;
  /** Refused at the recipient or the content: others may still go. */
  readonly oneMessage: boolean;
  /**
   * Certain: the server refused the message, or was never reached. A timeout
   * or a dropped connection is not, since it can come after the message went.
   */
  readonly nothingSent: boolean;

  constructor(cause: unknown) {
    super('The mail server did not take a message');
    this.name = 'MailError';
    const { code, responseCode, command, syscall } = cause as {
      code?: string;
      responseCode?: number;
      command?: string;
      syscall?: string;
    };
    this.code = code;
    this.responseCode = responseCode;
    this.oneMessage = command === 'RCPT TO' || command === 'DATA';
    this.nothingSent =
      (responseCode ?? 0) >= 400 || code === 'EDNS' || syscall === 'connect';
  }
}
