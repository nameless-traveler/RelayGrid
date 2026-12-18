// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { CreateInitiativeForm } from './create-initiative-form';

type Reply = () => Promise<Response>;

const created: Reply = () =>
  Promise.resolve(new Response('{}', { status: 201 }));

function apiError(
  status: number,
  code: string,
  fields?: Array<{ path: string; code: string }>,
): Reply {
  return () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          error: { code, message: 'SERVER WORDS', correlationId: 'c1', fields },
        }),
        { status },
      ),
    );
}

function replies(...list: Reply[]) {
  const fetchMock = vi.fn();

  for (const reply of list) {
    fetchMock.mockImplementationOnce(reply);
  }

  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
}

function sent(fetchMock: ReturnType<typeof replies>, call = 0) {
  const [url, init] = fetchMock.mock.calls[call] as unknown as [
    string,
    RequestInit,
  ];

  return {
    url,
    method: init.method,
    body: JSON.parse(String(init.body)) as unknown,
  };
}

const nameField = () => screen.getByLabelText('Name') as HTMLInputElement;
const statusField = () => screen.getByLabelText('Status') as HTMLSelectElement;
const startField = () =>
  screen.getByLabelText('Start date (optional)') as HTMLInputElement;
const dueField = () =>
  screen.getByLabelText('Due date (optional)') as HTMLInputElement;
const submit = () =>
  screen.getByRole('button', { name: /initiative|Creating/ });

function setDate(field: HTMLInputElement, value: string) {
  fireEvent.change(field, { target: { value } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockReset();
});

describe('creating an initiative', () => {
  it('works with the keyboard alone, sends what was entered, then opens the list', async () => {
    const fetchMock = replies(created);
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="acme" />);

    await user.tab();
    expect(document.activeElement).toBe(nameField());
    await user.keyboard('  Dock upgrade ');
    await user.tab();
    expect(document.activeElement).toBe(statusField());
    await user.selectOptions(statusField(), 'active');
    await user.tab();
    expect(document.activeElement).toBe(startField());
    setDate(startField(), '2026-01-05');
    await user.tab();
    expect(document.activeElement).toBe(dueField());
    setDate(dueField(), '2026-02-01');
    await user.tab();
    expect(document.activeElement).toBe(submit());
    await user.keyboard('{Enter}');

    expect(sent(fetchMock)).toEqual({
      url: '/v1/orgs/acme/initiatives',
      method: 'POST',
      body: {
        name: 'Dock upgrade',
        status: 'active',
        startDate: '2026-01-05',
        dueDate: '2026-02-01',
      },
    });

    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Created Dock upgrade');
    expect(document.activeElement).toBe(status);
    expect(
      screen
        .getByRole('link', { name: 'Open the list of initiatives' })
        .getAttribute('href'),
    ).toBe('/orgs/acme/initiatives');
    expect(router.replace).toHaveBeenCalledWith('/orgs/acme/initiatives');
  });

  it('starts planned with no dates, and sends no date that was not set', async () => {
    const fetchMock = replies(created);
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="a b" />);

    expect(statusField().value).toBe('planned');
    expect(
      [...statusField().options].map((option) => option.textContent),
    ).toEqual(['Planned', 'Active', 'On hold', 'Completed', 'Cancelled']);

    await user.type(nameField(), 'Only a name');
    await user.click(submit());

    expect(sent(fetchMock)).toEqual({
      url: '/v1/orgs/a%20b/initiatives',
      method: 'POST',
      body: { name: 'Only a name', status: 'planned' },
    });
    expect(router.replace).toHaveBeenCalledWith('/orgs/a%20b/initiatives');
  });

  it('limits the date inputs to the dates the API accepts', () => {
    render(<CreateInitiativeForm slug="acme" />);

    for (const field of [startField(), dueField()]) {
      expect(field.type).toBe('date');
      expect(field.min).toBe('2000-01-01');
      expect(field.max).toBe('2100-12-31');
    }
  });
});

describe('a mistake before sending', () => {
  it('shows a missing name next to its input, tied to it, focuses it, and sends nothing', async () => {
    const fetchMock = replies();
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="acme" />);

    await user.click(submit());

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Enter a name for the initiative.');
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    expect(nameField().getAttribute('aria-describedby')).toBe(alert.id);
    expect(document.activeElement).toBe(nameField());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('puts a due date before the start date on the due date and focuses it', async () => {
    const fetchMock = replies();
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="acme" />);

    await user.type(nameField(), 'Dock upgrade');
    setDate(startField(), '2026-02-01');
    setDate(dueField(), '2026-01-31');
    await user.click(submit());

    expect(screen.getByRole('alert').textContent).toBe(
      'The due date cannot be before the start date.',
    );
    expect(dueField().getAttribute('aria-invalid')).toBe('true');
    expect(startField().getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(dueField());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('focuses the first problem in page order', async () => {
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="acme" />);

    setDate(startField(), '2026-02-01');
    setDate(dueField(), '2026-01-31');
    await user.click(submit());

    expect(document.activeElement).toBe(nameField());
    expect(screen.getAllByRole('alert')).toHaveLength(2);
  });

  it('clears the name problem when the name is edited, and the due problem when either date is', async () => {
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="acme" />);

    setDate(startField(), '2026-02-01');
    setDate(dueField(), '2026-01-31');
    await user.click(submit());
    expect(screen.getAllByRole('alert')).toHaveLength(2);

    await user.type(nameField(), 'x');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(nameField().getAttribute('aria-invalid')).toBeNull();

    setDate(startField(), '2026-01-01');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('an answer that is not a success', () => {
  it('puts the API’s field codes next to their inputs, focuses the first, and keeps what was typed', async () => {
    replies(
      apiError(400, 'validation_failed', [
        { path: 'dueDate', code: 'before_start_date' },
      ]),
    );
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="acme" />);

    await user.type(nameField(), 'Dock upgrade');
    setDate(dueField(), '2026-01-31');
    await user.click(submit());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      'The due date cannot be before the start date.',
    );
    expect(alert.textContent).not.toContain('SERVER WORDS');
    expect(dueField().getAttribute('aria-describedby')).toBe(alert.id);
    expect(document.activeElement).toBe(dueField());
    expect(nameField().value).toBe('Dock upgrade');
    expect(dueField().value).toBe('2026-01-31');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([
    [403, 'not_allowed', 'Only owners and operators can make this change.'],
    [
      404,
      'not_found',
      'We could not find this. It may have been removed, or you may no longer be a member.',
    ],
    [
      429,
      'too_many_requests',
      'Too many attempts. Wait a minute, then try again.',
    ],
    [
      503,
      'unavailable',
      'We could not save this. Check your connection and try again.',
    ],
  ])(
    'says so, in our words, on a %i, and focuses the message',
    async (status, code, text) => {
      replies(apiError(status, code));
      const user = userEvent.setup();
      render(<CreateInitiativeForm slug="acme" />);

      await user.type(nameField(), 'Dock upgrade');
      await user.click(submit());

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe(text);
      expect(document.activeElement).toBe(alert);
      expect(nameField().value).toBe('Dock upgrade');
      expect(router.replace).not.toHaveBeenCalled();
    },
  );

  it('says so when the request never arrives, and lets the visitor try again', async () => {
    const fetchMock = replies(
      () => Promise.reject(new TypeError('offline')),
      created,
    );
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="acme" />);

    await user.type(nameField(), 'Dock upgrade');
    await user.click(submit());
    expect((await screen.findByRole('alert')).textContent).toContain(
      'We could not save this',
    );

    await user.click(submit());
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends a visitor whose session ended back to sign in', async () => {
    replies(apiError(401, 'unauthorized'));
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="acme" />);

    await user.type(nameField(), 'Dock upgrade');
    await user.click(submit());

    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/sign-in'),
    );
  });

  it('sends one request while one is on its way', async () => {
    let finish: (response: Response) => void = () => undefined;
    const fetchMock = replies(
      () => new Promise<Response>((resolve) => (finish = resolve)),
    );
    const user = userEvent.setup();
    render(<CreateInitiativeForm slug="acme" />);

    await user.type(nameField(), 'Dock upgrade');
    await user.click(submit());
    expect(submit().textContent).toBe('Creating…');
    fireEvent.submit(nameField().closest('form') as HTMLFormElement);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    finish(new Response('{}', { status: 201 }));
    expect(await screen.findByRole('status')).toBeTruthy();
  });
});
