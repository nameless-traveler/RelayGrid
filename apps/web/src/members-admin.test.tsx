// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { AcceptInvitation } from './accept-invitation';
import { emailProblem, inviteFailed } from './invitation-shared';
import { InviteForm, WaitingInvitations } from './members-admin';

let container: HTMLElement;
let root: Root;
const send = vi.fn();

beforeEach(() => {
  (globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  vi.stubGlobal('fetch', send);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  send.mockReset();
  router.refresh.mockReset();
  router.replace.mockReset();
});

const render = (node: React.ReactNode) => act(async () => root.render(node));

const press = (name: string) =>
  act(async () => {
    [...container.querySelectorAll('button')]
      .find((one) => one.textContent === name)!
      .click();
  });

const type = (value: string) =>
  act(async () => {
    const input = container.querySelector<HTMLInputElement>('input')!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

const text = () => container.textContent;
const focused = () => document.activeElement?.textContent;

const answer = (status: number, body: unknown = {}) =>
  send.mockImplementation(() =>
    Promise.resolve(
      new Response(status === 204 ? null : JSON.stringify(body), { status }),
    ),
  );

const refused = (code: string) => ({
  error: { code, message: 'x', correlationId: 'c' },
});

describe('InviteForm', () => {
  const form = <InviteForm slug="acme" roles={['contributor', 'viewer']} />;

  it('offers the roles it is given, contributor first', async () => {
    await render(<InviteForm slug="acme" roles={['owner', 'contributor']} />);

    const select = container.querySelector('select')!;

    expect([...select.options].map((option) => option.value)).toEqual([
      'owner',
      'contributor',
    ]);
    expect(select.value).toBe('contributor');
  });

  it('sends the address and role, says so, and reads the page again', async () => {
    answer(201);
    await render(form);
    await type('  new@example.com ');
    await press('Send invitation');

    expect(send).toHaveBeenCalledWith(
      '/v1/orgs/acme/invitations',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: 'new@example.com', role: 'contributor' }),
      }),
    );
    expect(focused()).toBe('Invitation sent to new@example.com.');
    expect(container.querySelector('input')!.value).toBe('');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('refuses what is no address without sending it', async () => {
    await render(form);
    await type('nobody');
    await press('Send invitation');

    expect(send).not.toHaveBeenCalled();
    expect(text()).toContain(emailProblem);
    expect(document.activeElement).toBe(container.querySelector('input'));
  });

  it('shows why the API refused, and focuses it', async () => {
    answer(409, refused('already_member'));
    await render(form);
    await type('con@example.com');
    await press('Send invitation');

    expect(focused()).toBe('That address already belongs to a member.');
  });

  it.each([
    [
      400,
      {
        error: {
          code: 'validation_failed',
          message: 'x',
          correlationId: 'c',
          fields: [{ path: 'email', code: 'invalid_format' }],
        },
      },
      emailProblem,
    ],
    [500, {}, inviteFailed],
  ])('handles a %i', async (status, body, shown) => {
    answer(status, body);
    await render(form);
    await type('new@example.com');
    await press('Send invitation');

    expect(text()).toContain(shown);
  });

  it('goes to sign-in when the session is gone, and says so when offline', async () => {
    answer(401);
    await render(form);
    await type('new@example.com');
    await press('Send invitation');
    expect(router.replace).toHaveBeenCalledWith('/sign-in');

    send.mockImplementation(() => Promise.reject(new Error('offline')));
    await press('Send invitation');
    expect(text()).toContain(inviteFailed);
  });
});

describe('WaitingInvitations', () => {
  const items = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'new@example.com',
      role: 'viewer' as const,
      createdAt: '2026-12-30T10:00:00.000Z',
      expiresAt: '2027-01-06T10:00:00.000Z',
      canWithdraw: true,
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'boss@example.com',
      role: 'owner' as const,
      createdAt: '2026-12-30T10:00:00.000Z',
      expiresAt: '2027-01-06T10:00:00.000Z',
      canWithdraw: false,
    },
  ];
  const list = <WaitingInvitations slug="acme" items={items} />;

  it('lists each with its role and end, and a button only where it may be withdrawn', async () => {
    await render(list);

    expect(text()).toContain('viewer, expires 6 January 2027, 10:00 UTC');
    expect(
      [...container.querySelectorAll('button')].map((one) =>
        one.getAttribute('aria-label'),
      ),
    ).toEqual(['Withdraw the invitation to new@example.com']);
  });

  it('says when none waits', async () => {
    await render(<WaitingInvitations slug="acme" items={[]} />);

    expect(text()).toContain('No invitation is waiting.');
  });

  it.each([204, 404])(
    'withdraws (%i) and reads the page again',
    async (status) => {
      answer(status);
      await render(list);
      await press('Withdraw');

      expect(send).toHaveBeenCalledWith(
        `/v1/orgs/acme/invitations/${items[0]!.id}`,
        { method: 'DELETE' },
      );
      expect(focused()).toBe(
        'The invitation to new@example.com no longer works.',
      );
      expect(router.refresh).toHaveBeenCalled();
    },
  );

  it.each([
    [403, 'Your role does not allow that.'],
    [500, 'We could not withdraw the invitation. Try again.'],
  ])('says why a %i failed', async (status, shown) => {
    answer(status);
    await render(list);
    await press('Withdraw');

    expect(focused()).toBe(shown);
  });

  it('goes to sign-in when the session is gone, and says so when offline', async () => {
    answer(401);
    await render(list);
    await press('Withdraw');
    expect(router.replace).toHaveBeenCalledWith('/sign-in');

    send.mockImplementation(() => Promise.reject(new Error('offline')));
    await press('Withdraw');
    expect(text()).toContain('We could not withdraw the invitation.');
  });
});

describe('AcceptInvitation', () => {
  const token = 't'.repeat(43);
  const button = <AcceptInvitation token={token} />;

  it('joins and opens the organization', async () => {
    answer(200, { organization: { slug: 'acme' } });
    await render(button);
    await press('Accept invitation');

    expect(send).toHaveBeenCalledWith(
      '/v1/invitations/accept',
      expect.objectContaining({ body: JSON.stringify({ token }) }),
    );
    expect(router.replace).toHaveBeenCalledWith('/orgs/acme');
  });

  it.each([401, 403, 404])(
    'reads the page again after a %i',
    async (status) => {
      answer(status, refused('invitation_invalid'));
      await render(button);
      await press('Accept invitation');

      expect(router.refresh).toHaveBeenCalled();
    },
  );

  it('says when it did not work', async () => {
    answer(500);
    await render(button);
    await press('Accept invitation');
    expect(focused()).toBe('We could not add you. Try again.');

    send.mockImplementation(() => Promise.reject(new Error('offline')));
    await press('Accept invitation');
    expect(text()).toContain('Check your connection');
  });
});
