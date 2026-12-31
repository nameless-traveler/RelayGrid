// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { EditInitiativeForm } from './edit-initiative-form';

type Reply = () => Promise<Response>;

const saved: Reply = () => Promise.resolve(new Response('{}', { status: 200 }));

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

const eve = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';
const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const gone = 'f0f0f0f0-0000-4000-8000-000000000000';
const members = [
  { userId: me, label: 'Me (me@example.com)' },
  { userId: eve, label: 'Eve (eve@example.com)' },
];
const initial = {
  name: 'Dock upgrade',
  status: 'active',
  startDate: '2026-01-05',
  dueDate: '2026-02-01',
  ownerUserId: eve,
};

function show(values = initial) {
  return render(
    <EditInitiativeForm
      slug="acme"
      initiativeId="i 1"
      initial={values}
      members={members}
    />,
  );
}

const nameField = () => screen.getByLabelText('Name') as HTMLInputElement;
const statusField = () => screen.getByLabelText('Status') as HTMLSelectElement;
const startField = () =>
  screen.getByLabelText('Start date (optional)') as HTMLInputElement;
const dueField = () =>
  screen.getByLabelText('Due date (optional)') as HTMLInputElement;
const ownerField = () => screen.getByLabelText('Owner') as HTMLSelectElement;
const save = () => screen.getByRole('button', { name: /Save changes|Saving/ });
const message = () => document.querySelector('[role="status"]') as HTMLElement;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockReset();
  router.refresh.mockReset();
});

describe('editing an initiative', () => {
  it('starts with what is stored, and offers each member, "No owner", and nobody else', () => {
    show();

    expect(nameField().value).toBe('Dock upgrade');
    expect(statusField().value).toBe('active');
    expect(startField().value).toBe('2026-01-05');
    expect(dueField().value).toBe('2026-02-01');
    expect(ownerField().value).toBe(eve);
    expect(
      Array.from(ownerField().options).map((option) => option.text),
    ).toEqual(['No owner', 'Me (me@example.com)', 'Eve (eve@example.com)']);
    expect(message().textContent).toBe('');
  });

  it('keeps an owner who left as the choice, labelled, instead of silently clearing it', () => {
    show({ ...initial, ownerUserId: gone });

    expect(ownerField().value).toBe(gone);
    expect(
      Array.from(ownerField().options).map((option) => option.text),
    ).toContain('Former member (not active)');
  });

  it('works with the keyboard alone, sends only what changed, and says it saved', async () => {
    const fetchMock = replies(saved);
    const user = userEvent.setup();
    show();

    await user.tab();
    expect(document.activeElement).toBe(nameField());
    // Tabbing into a field selects its text, so typing replaces it.
    await user.keyboard('Dock rebuild');
    await user.tab();
    expect(document.activeElement).toBe(statusField());
    await user.tab();
    expect(document.activeElement).toBe(startField());
    await user.tab();
    expect(document.activeElement).toBe(dueField());
    await user.tab();
    expect(document.activeElement).toBe(ownerField());
    await user.selectOptions(ownerField(), me);
    await user.tab();
    expect(document.activeElement).toBe(save());
    await user.keyboard('{Enter}');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sent(fetchMock)).toEqual({
      url: '/v1/orgs/acme/initiatives/i%201',
      method: 'PATCH',
      body: {
        name: 'Dock rebuild',
        ownerUserId: me,
        expected: { name: 'Dock upgrade', ownerUserId: eve },
      },
    });
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(document.activeElement).toBe(message());
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(nameField().value).toBe('Dock rebuild');
  });

  it('sends no request when nothing changed, and says so', async () => {
    const fetchMock = replies();
    const user = userEvent.setup();
    show();

    await user.click(save());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(message().textContent).toBe('There is nothing to change.');
    expect(document.activeElement).toBe(message());
  });

  it('takes what was saved as the new starting point, so the same change is not sent twice', async () => {
    const fetchMock = replies(saved);
    const user = userEvent.setup();
    show();

    await user.selectOptions(statusField(), 'on_hold');
    await user.click(save());
    await screen.findByText('Saved.');
    await user.click(save());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(message().textContent).toBe('There is nothing to change.');
  });

  it('clears a date and the owner with null', async () => {
    const fetchMock = replies(saved);
    const user = userEvent.setup();
    show();

    fireEvent.change(startField(), { target: { value: '' } });
    await user.selectOptions(ownerField(), '');
    await user.click(save());

    expect(sent(fetchMock).body).toEqual({
      startDate: null,
      ownerUserId: null,
      expected: { startDate: '2026-01-05', ownerUserId: eve },
    });
  });

  it('removes the saved message as soon as anything is edited', async () => {
    replies(saved);
    const user = userEvent.setup();
    show();

    await user.selectOptions(statusField(), 'on_hold');
    await user.click(save());
    await screen.findByText('Saved.');
    await user.type(nameField(), '!');

    expect(message().textContent).toBe('');
  });

  it('shows problems next to their inputs without a request, and focuses the first', async () => {
    const fetchMock = replies();
    const user = userEvent.setup();
    show();

    await user.clear(nameField());
    fireEvent.change(dueField(), { target: { value: '2026-01-01' } });
    await user.click(save());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Enter a name for the initiative.')).toBeTruthy();
    expect(
      screen.getByText('The due date cannot be before the start date.'),
    ).toBeTruthy();
    expect(document.activeElement).toBe(nameField());
  });

  it('focuses the start date when that is the first problem', async () => {
    const user = userEvent.setup();
    show();

    fireEvent.change(startField(), { target: { value: '1999-12-31' } });
    await user.click(save());

    expect(screen.getByText(/Enter a date from/)).toBeTruthy();
    expect(document.activeElement).toBe(startField());
  });

  it('clears a field’s problem when it is edited, and the due-date problem when either date is', async () => {
    const user = userEvent.setup();
    show();

    fireEvent.change(dueField(), { target: { value: '2026-01-01' } });
    await user.click(save());
    expect(
      screen.getByText('The due date cannot be before the start date.'),
    ).toBeTruthy();

    fireEvent.change(startField(), { target: { value: '2025-12-01' } });
    expect(
      screen.queryByText('The due date cannot be before the start date.'),
    ).toBeNull();
  });

  it.each([
    [
      'not an active member',
      'not_active_member',
      'ownerUserId',
      'Choose a current member of the organization.',
    ],
    [
      'out of order',
      'before_start_date',
      'dueDate',
      'The due date cannot be before the start date.',
    ],
  ])(
    'shows the API’s problem when the owner or dates are refused (%s), in our words, and focuses it',
    async (_name, code, path, text) => {
      replies(apiError(400, 'validation_failed', [{ path, code }]));
      const user = userEvent.setup();
      show();

      await user.selectOptions(statusField(), 'on_hold');
      await user.click(save());

      expect(await screen.findByText(text)).toBeTruthy();
      expect(document.body.textContent).not.toContain('SERVER WORDS');
      expect(document.activeElement).toBe(
        path === 'ownerUserId' ? ownerField() : dueField(),
      );
      expect(router.refresh).not.toHaveBeenCalled();
    },
  );

  it.each([
    [403, 'forbidden', 'Only owners and operators can make this change.'],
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
    'answers %i in our own words, never the server’s, and takes focus',
    async (status, code, text) => {
      replies(apiError(status, code));
      const user = userEvent.setup();
      show();

      await user.selectOptions(statusField(), 'on_hold');
      await user.click(save());

      expect(await screen.findByText(text)).toBeTruthy();
      expect(document.body.textContent).not.toContain('SERVER WORDS');
      expect(document.activeElement?.textContent).toBe(text);
      expect(router.refresh).not.toHaveBeenCalled();
    },
  );

  it('says it could not save when the request itself fails', async () => {
    replies(() => Promise.reject(new TypeError('network')));
    const user = userEvent.setup();
    show();

    await user.selectOptions(statusField(), 'on_hold');
    await user.click(save());

    expect(
      await screen.findByText(
        'We could not save this. Check your connection and try again.',
      ),
    ).toBeTruthy();
    expect(save().textContent).toBe('Save changes');
  });

  it('sends a signed-out visitor to sign-in', async () => {
    replies(apiError(401, 'unauthorized'));
    const user = userEvent.setup();
    show();

    await user.selectOptions(statusField(), 'on_hold');
    await user.click(save());

    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/sign-in'),
    );
  });

  it('sends one request at a time', async () => {
    let finish: (response: Response) => void = () => undefined;
    const fetchMock = replies(
      () => new Promise<Response>((resolve) => (finish = resolve)),
    );
    const user = userEvent.setup();
    show();

    await user.selectOptions(statusField(), 'on_hold');
    await user.click(save());
    expect(save().textContent).toBe('Saving…');
    fireEvent.submit(save().closest('form') as HTMLFormElement);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    finish(new Response('{}', { status: 200 }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(save().textContent).toBe('Save changes');
  });
});

describe('the heading of the edit form', () => {
  it('names it for a screen reader, and is hidden from sight', () => {
    show();

    expect(
      screen.getByRole('heading', { level: 2, name: 'Edit initiative' })
        .className,
    ).toBe('rg-visually-hidden');
  });
});
