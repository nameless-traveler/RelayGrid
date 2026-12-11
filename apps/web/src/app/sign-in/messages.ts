/**
 * What can go wrong on the sign-in page, and the text for each. The text is
 * chosen from a code or a status, never copied from the server's message
 * (ADR 0007), so a change on the server cannot put its wording on the page.
 */
export type SignInProblem =
  | 'invalid_email'
  | 'link_invalid'
  | 'sign_in_failed'
  | 'too_many_requests'
  | 'unavailable';

const texts: Record<SignInProblem, string> = {
  invalid_email: 'Enter a valid email address, like name@company.com.',
  link_invalid:
    'That sign-in link has expired or was already used. Enter your email to get a new one.',
  sign_in_failed: 'We could not sign you in. Enter your email to try again.',
  too_many_requests: 'Too many attempts. Wait a minute, then try again.',
  unavailable:
    'We could not send the link. Check your connection and try again.',
};

export function problemText(problem: SignInProblem): string {
  return texts[problem];
}

/**
 * The reason a request for a link failed: its HTTP status, or `null` when the
 * request never got an answer (offline, or the web server is down).
 */
export function problemFromStatus(status: number | null): SignInProblem {
  if (status === 400) {
    return 'invalid_email';
  }

  if (status === 429) {
    return 'too_many_requests';
  }

  return 'unavailable';
}

/**
 * `/sign-in?signed-out=1` is where sign-out sends the visitor, so the page can
 * say so and put focus there instead of leaving it on nothing.
 */
export function cameFromSignOut(param: string | string[] | undefined): boolean {
  return (Array.isArray(param) ? param[0] : param) === '1';
}

/**
 * The `error` in `/sign-in?error=…` (as the page receives it), which Better Auth adds when it sends the
 * visitor back from a link that did not work. `INVALID_TOKEN` covers a link
 * that expired, was already used, or never existed (the API does not tell them
 * apart); any other code gets the general text.
 */
export function problemFromLinkError(
  param: string | string[] | undefined,
): SignInProblem | undefined {
  // A repeated `?error=a&error=b` arrives as an array; the first one counts.
  const code = Array.isArray(param) ? param[0] : param;

  if (code === undefined) {
    return undefined;
  }

  return code === 'INVALID_TOKEN' ? 'link_invalid' : 'sign_in_failed';
}
