import { describe, expect, it } from 'vitest';

import {
  cameFromSignOut,
  problemFromLinkError,
  problemFromStatus,
  problemText,
  type SignInProblem,
} from './messages';

describe('problemFromStatus', () => {
  it.each([
    [400, 'invalid_email'],
    [429, 'too_many_requests'],
    [403, 'unavailable'],
    [500, 'unavailable'],
    [502, 'unavailable'],
    [null, 'unavailable'],
  ] as const)('maps %s to %s', (status, expected) => {
    expect(problemFromStatus(status)).toBe(expected);
  });
});

describe('problemFromLinkError', () => {
  it('says nothing when the visitor did not come from a bad link', () => {
    expect(problemFromLinkError(undefined)).toBeUndefined();
  });

  it('treats an invalid token as an expired or used link', () => {
    expect(problemFromLinkError('INVALID_TOKEN')).toBe('link_invalid');
  });

  it('uses the first of a repeated parameter and gives an empty one the general text', () => {
    expect(problemFromLinkError(['INVALID_TOKEN', 'other'])).toBe(
      'link_invalid',
    );
    expect(problemFromLinkError(['other', 'INVALID_TOKEN'])).toBe(
      'sign_in_failed',
    );
    expect(problemFromLinkError('')).toBe('sign_in_failed');
    expect(problemFromLinkError([])).toBeUndefined();
  });

  it('gives any other code the general text, whatever the code says', () => {
    expect(problemFromLinkError('failed_to_create_session')).toBe(
      'sign_in_failed',
    );
    expect(problemFromLinkError('<script>alert(1)</script>')).toBe(
      'sign_in_failed',
    );
  });
});

describe('cameFromSignOut', () => {
  it('is true only for the flag that sign-out adds', () => {
    expect(cameFromSignOut('1')).toBe(true);
    expect(cameFromSignOut(['1', '0'])).toBe(true);
    expect(cameFromSignOut(undefined)).toBe(false);
    expect(cameFromSignOut('')).toBe(false);
    expect(cameFromSignOut('0')).toBe(false);
    expect(cameFromSignOut([])).toBe(false);
  });
});

describe('problemText', () => {
  it('has different, non-empty text for every problem', () => {
    const problems: SignInProblem[] = [
      'invalid_email',
      'link_invalid',
      'sign_in_failed',
      'too_many_requests',
      'unavailable',
    ];
    const texts = problems.map(problemText);

    expect(texts.every((text) => text.length > 10)).toBe(true);
    expect(new Set(texts).size).toBe(problems.length);
  });
});
