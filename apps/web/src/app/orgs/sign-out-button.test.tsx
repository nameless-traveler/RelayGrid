// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { SignOutButton } from './sign-out-button';

function answers(status: number) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response('{}', { status })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockClear();
  router.refresh.mockClear();
});

describe('SignOutButton', () => {
  it('ends the session with the keyboard alone, then goes to the sign-in page', async () => {
    const fetchMock = answers(200);
    const user = userEvent.setup();
    render(<SignOutButton />);

    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Sign out' }),
    );
    await user.keyboard('{Enter}');

    await vi.waitFor(() => expect(router.replace).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('/api/auth/sign-out');
    expect(init.method).toBe('POST');
    expect(router.replace).toHaveBeenCalledWith('/sign-in?signed-out=1');
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('sends one request while one is on its way', async () => {
    let finish: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => (finish = resolve)),
    );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<SignOutButton />);

    await user.click(screen.getByRole('button'));
    await user.click(screen.getByRole('button'));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button').textContent).toBe('Signing out…');

    finish(new Response('{}', { status: 200 }));
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalled());
  });

  it.each([
    ['refuses', () => answers(500)],
    [
      'cannot be reached',
      () =>
        vi.stubGlobal(
          'fetch',
          vi.fn(() => Promise.reject(new TypeError('offline'))),
        ),
    ],
  ])(
    'stays on the page with a message in focus when the server %s',
    async (_name, arrange) => {
      arrange();
      const user = userEvent.setup();
      render(<SignOutButton />);

      await user.click(screen.getByRole('button'));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe('We could not sign you out. Try again.');
      expect(document.activeElement).toBe(alert);
      expect(router.replace).not.toHaveBeenCalled();
      expect(screen.getByRole('button').textContent).toBe('Sign out');
    },
  );

  it('works on a second try after a failure', async () => {
    answers(500);
    const user = userEvent.setup();
    render(<SignOutButton />);
    await user.click(screen.getByRole('button'));
    await screen.findByRole('alert');

    answers(200);
    await user.click(screen.getByRole('button'));

    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/sign-in?signed-out=1'),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
