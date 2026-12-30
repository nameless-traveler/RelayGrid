// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { problemText } from './messages';
import { SignInForm } from './sign-in-form';

function answers(status: number, body: BodyInit = '{}') {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(body, { status })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function sentRequest(fetchMock: ReturnType<typeof answers>) {
  const [url, init] = fetchMock.mock.calls[0] as unknown as [
    string,
    RequestInit,
  ];
  return { url, method: init.method, body: JSON.parse(String(init.body)) };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('asking for a link', () => {
  it('works with the keyboard alone and moves focus to the confirmation', async () => {
    const fetchMock = answers(200);
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('Email'));
    await user.keyboard('  ada@example.com  {Enter}');

    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('ada@example.com');
    expect(document.activeElement).toBe(status);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentRequest(fetchMock)).toEqual({
      url: '/api/auth/sign-in/magic-link',
      method: 'POST',
      body: {
        email: 'ada@example.com',
        callbackURL: '/orgs',
        errorCallbackURL: '/sign-in',
      },
    });
  });

  it('lands where it is told to, as an invitation needs', async () => {
    const fetchMock = answers(200);
    const user = userEvent.setup();
    render(<SignInForm callbackURL="/invitations/accept?token=abc" />);

    await user.type(screen.getByLabelText('Email'), 'ada@example.com{Enter}');
    await screen.findByRole('status');

    expect(sentRequest(fetchMock).body).toMatchObject({
      callbackURL: '/invitations/accept?token=abc',
    });
  });

  it('sends only one request while one is on its way', async () => {
    let finish: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => (finish = resolve)),
    );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.type(screen.getByLabelText('Email'), 'ada@example.com{Enter}');
    await user.keyboard('{Enter}');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Sending…' }).textContent).toBe(
      'Sending…',
    );

    finish(new Response('{}', { status: 200 }));
    await screen.findByRole('status');
  });

  it('lets the visitor go back and use another address, with focus on the field', async () => {
    answers(200);
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.type(screen.getByLabelText('Email'), 'ada@example.com{Enter}');
    await user.click(
      await screen.findByRole('button', { name: 'Use a different email' }),
    );

    expect(screen.queryByRole('status')).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('Email'));
  });
});

describe('after signing out', () => {
  it('says so with focus on it, since the button that had focus is gone', () => {
    render(<SignInForm signedOut />);

    const status = screen.getByRole('status');
    expect(status.textContent).toBe('You are signed out.');
    expect(document.activeElement).toBe(status);
  });

  it('leaves focus to a message about a bad link when both apply', () => {
    render(<SignInForm signedOut linkProblem="link_invalid" />);

    expect(document.activeElement).toBe(screen.getByRole('alert'));
  });

  it('drops the note once a link is requested, so it does not sit beside a new message', async () => {
    answers(503);
    const user = userEvent.setup();
    render(<SignInForm signedOut />);

    await user.type(screen.getByLabelText('Email'), 'ada@example.com{Enter}');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(problemText('unavailable'));
    expect(document.activeElement).toBe(alert);
    expect(screen.queryByText('You are signed out.')).toBeNull();
  });

  it('does not say it on an ordinary visit', () => {
    render(<SignInForm />);

    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('when something goes wrong', () => {
  it('rejects a malformed address without a request and ties the error to the field', async () => {
    const fetchMock = answers(200);
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.type(screen.getByLabelText('Email'), 'not-an-email{Enter}');

    const field = screen.getByLabelText('Email');
    const error = screen.getByRole('alert');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(error.textContent).toBe(problemText('invalid_email'));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe(error.id);
    expect(document.activeElement).toBe(field);
  });

  it('puts focus back on the field when the same wrong address is sent again', async () => {
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.type(screen.getByLabelText('Email'), 'nope{Enter}');
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Email me a link' }),
    );
    await user.keyboard('{Enter}');

    expect(document.activeElement).toBe(screen.getByLabelText('Email'));
  });

  it('shows the same field error when the server refuses the address', async () => {
    answers(400, JSON.stringify({ message: 'server wording' }));
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.type(screen.getByLabelText('Email'), 'ada@example.com{Enter}');

    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe(problemText('invalid_email'));
    expect(document.activeElement).toBe(screen.getByLabelText('Email'));
  });

  it.each([
    [429, 'too_many_requests'],
    [500, 'unavailable'],
  ] as const)(
    'answers %s with text of its own, never the server message, and focuses it',
    async (status, problem) => {
      answers(status, JSON.stringify({ message: 'server wording' }));
      const user = userEvent.setup();
      render(<SignInForm />);

      await user.type(screen.getByLabelText('Email'), 'ada@example.com{Enter}');

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe(problemText(problem));
      expect(document.body.textContent).not.toContain('server wording');
      expect(document.activeElement).toBe(alert);
      expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe(
        'ada@example.com',
      );
    },
  );

  it('reports an unreachable server the same way as a failing one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.type(screen.getByLabelText('Email'), 'ada@example.com{Enter}');

    expect((await screen.findByRole('alert')).textContent).toBe(
      problemText('unavailable'),
    );
  });

  it('shows why a link did not work as soon as the page opens, with focus on it', () => {
    render(<SignInForm linkProblem="link_invalid" />);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(problemText('link_invalid'));
    expect(document.activeElement).toBe(alert);
  });
});
