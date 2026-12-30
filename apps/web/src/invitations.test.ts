import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const visitor = vi.hoisted(() => ({ cookie: '' }));

vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ toString: () => visitor.cookie }),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  notFound: () => {
    throw new Error('not-found');
  },
}));

import {
  acceptPath,
  emailProblem,
  inviteFailed,
  inviteOutcome,
} from './invitation-shared';
import { fetchInvitations, lookUpInvitation } from './invitations';

const token = 't'.repeat(43);

function answers(status: number, body: unknown = {}) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );
  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
}

const refused = (code: string, fields?: { path: string; code: string }[]) => ({
  error: { code, message: 'x', correlationId: 'c', ...(fields && { fields }) },
});

beforeEach(() => {
  visitor.cookie = 'session=abc';
  vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('fetchInvitations', () => {
  const page = {
    items: [],
    nextCursor: null,
    invitableRoles: ['viewer'],
  };

  it('reads every waiting invitation in one page', async () => {
    const fetchMock = answers(200, page);

    expect(await fetchInvitations('a b')).toEqual(page);
    expect(String((fetchMock.mock.calls[0] as unknown as [URL])[0])).toBe(
      'http://127.0.0.1:4000/v1/orgs/a%20b/invitations?limit=100',
    );
  });

  it.each([
    [401, 'redirect:/sign-in'],
    [403, 'not-found'],
    [404, 'not-found'],
    [500, 'The API answered 500'],
  ])('turns %i into %s', async (status, message) => {
    answers(status);

    await expect(fetchInvitations('acme')).rejects.toThrow(message);
  });

  it('sends a visitor without cookies to sign in', async () => {
    visitor.cookie = '';

    await expect(fetchInvitations('acme')).rejects.toThrow('redirect:/sign-in');
  });
});

describe('lookUpInvitation', () => {
  const offer = {
    organization: { name: 'Acme', slug: 'acme' },
    role: 'viewer',
  };

  it('posts the token in the body and reads the offer', async () => {
    const fetchMock = answers(200, { invitation: offer });

    expect(await lookUpInvitation(token)).toEqual({ kind: 'offer', offer });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ];
    expect(String(url)).toBe('http://127.0.0.1:4000/v1/invitations/lookup');
    expect(init.body).toBe(JSON.stringify({ token }));
  });

  it.each([
    [403, 'invitation_for_other_address', { kind: 'other_address' }],
    [404, 'invitation_invalid', { kind: 'invalid' }],
  ])('reads %i %s', async (status, code, found) => {
    answers(status, refused(code));

    expect(await lookUpInvitation(token)).toEqual(found);
  });

  it('throws for any other answer, and signs in the signed-out', async () => {
    answers(500, refused('internal_error'));
    await expect(lookUpInvitation(token)).rejects.toThrow('answered 500');

    answers(401);
    await expect(lookUpInvitation(token)).rejects.toThrow('redirect:/sign-in');

    visitor.cookie = '';
    await expect(lookUpInvitation(token)).rejects.toThrow('redirect:/sign-in');
  });
});

describe('what inviting answers', () => {
  const answer = (status: number, body: unknown = {}) =>
    inviteOutcome(new Response(JSON.stringify(body), { status }));

  it('is sent or signed out', async () => {
    expect(await answer(201)).toEqual({ kind: 'sent' });
    expect(await answer(401)).toEqual({ kind: 'signed_out' });
  });

  it('puts a refused address next to its field', async () => {
    expect(
      await answer(
        400,
        refused('validation_failed', [
          { path: 'email', code: 'invalid_format' },
        ]),
      ),
    ).toEqual({ kind: 'email', problem: emailProblem });
  });

  it.each([
    'already_member',
    'invitation_waiting',
    'too_many_invitations',
    'invitation_sender_limit',
    'invitation_address_limit',
    'email_not_sent',
    'forbidden',
  ])('has words for %s', async (code) => {
    const outcome = await answer(409, refused(code));

    expect(outcome).toMatchObject({ kind: 'failed' });
    expect(outcome).not.toEqual({ kind: 'failed', problem: inviteFailed });
  });

  it('says something went wrong for what it does not know', async () => {
    expect(await answer(500, refused('internal_error'))).toEqual({
      kind: 'failed',
      problem: inviteFailed,
    });
    expect(await inviteOutcome(new Response('no', { status: 502 }))).toEqual({
      kind: 'failed',
      problem: inviteFailed,
    });
  });

  it('addresses the accept page with the token in the query', () => {
    expect(acceptPath(token)).toBe(`/invitations/accept?token=${token}`);
  });
});
