// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { WorkstreamForm } from './workstream-form';

type Reply = () => Promise<Response>;

const created: Reply = () =>
  Promise.resolve(new Response('{}', { status: 201 }));
const changed: Reply = () =>
  Promise.resolve(new Response('{}', { status: 200 }));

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

function sent(fetchMock: ReturnType<typeof replies>) {
  const [url, init] = fetchMock.mock.calls[0] as unknown as [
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
const members = [
  { userId: me, label: 'Me (me@example.com)' },
  { userId: eve, label: 'Eve (eve@example.com)' },
];

function create() {
  return render(
    <WorkstreamForm slug="acme" initiativeId="i 1" members={members} />,
  );
}

function edit(initial = { name: 'Customs', ownerUserId: eve }) {
  return render(
    <WorkstreamForm
      slug="acme"
      initiativeId="i 1"
      workstream={{ id: 'w/1', initial }}
      members={members}
    />,
  );
}

const nameField = () => screen.getByLabelText('Name') as HTMLInputElement;
const ownerField = () => screen.getByLabelText('Owner') as HTMLSelectElement;
const button = () => screen.getByRole('button') as HTMLButtonElement;
const message = () => document.querySelector('[role="status"]') as HTMLElement;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockReset();
  router.refresh.mockReset();
});

describe('creating a workstream', () => {
  it('starts empty, with "No owner" chosen and a button that says what it does', () => {
    create();

    expect(nameField().value).toBe('');
    expect(ownerField().value).toBe('');
    expect(button().textContent).toBe('Create workstream');
  });

  it('works with the keyboard alone, posts the trimmed name and owner, and returns to the initiative', async () => {
    const fetchMock = replies(created);
    const user = userEvent.setup();
    create();

    await user.tab();
    expect(document.activeElement).toBe(nameField());
    await user.keyboard('  Customs ');
    await user.tab();
    expect(document.activeElement).toBe(ownerField());
    await user.selectOptions(ownerField(), me);
    await user.tab();
    expect(document.activeElement).toBe(button());
    await user.keyboard('{Enter}');

    expect(sent(fetchMock)).toEqual({
      url: '/v1/orgs/acme/initiatives/i%201/workstreams',
      method: 'POST',
      body: { name: 'Customs', ownerUserId: me },
    });
    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith(
        '/orgs/acme/initiatives/i%201',
      ),
    );
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('sends no owner when none is chosen', async () => {
    const fetchMock = replies(created);
    const user = userEvent.setup();
    create();

    await user.type(nameField(), 'Customs');
    await user.click(button());

    expect(sent(fetchMock).body).toEqual({ name: 'Customs' });
  });

  it('explains a blank name at the name, focuses it, and sends nothing', async () => {
    const fetchMock = replies();
    const user = userEvent.setup();
    create();

    await user.click(button());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a name for the workstream.')).toBeTruthy();
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(nameField());

    await user.type(nameField(), 'a');
    expect(screen.queryByText('Enter a name for the workstream.')).toBeNull();
  });

  it('words the API’s refusal of the name for a workstream, not an initiative', async () => {
    replies(
      apiError(400, 'validation_failed', [{ path: 'name', code: 'too_small' }]),
    );
    const user = userEvent.setup();
    create();

    await user.type(nameField(), 'Customs');
    await user.click(button());

    expect(
      await screen.findByText('Enter a name for the workstream.'),
    ).toBeTruthy();
    expect(document.activeElement).toBe(nameField());
  });

  it('shows the API’s refusal of the owner at the owner, in our words', async () => {
    replies(
      apiError(400, 'validation_failed', [
        { path: 'ownerUserId', code: 'not_active_member' },
      ]),
    );
    const user = userEvent.setup();
    create();

    await user.type(nameField(), 'Customs');
    await user.selectOptions(ownerField(), eve);
    await user.click(button());

    expect(
      await screen.findByText('Choose a current member of the organization.'),
    ).toBeTruthy();
    expect(document.activeElement).toBe(ownerField());
    expect(document.body.textContent).not.toContain('SERVER WORDS');
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('changing a workstream', () => {
  it('starts with what is stored', () => {
    edit();

    expect(nameField().value).toBe('Customs');
    expect(ownerField().value).toBe(eve);
    expect(button().textContent).toBe('Save changes');
  });

  it('patches only what changed, says Saved. with focus on it, and refreshes', async () => {
    const fetchMock = replies(changed);
    const user = userEvent.setup();
    edit();

    await user.selectOptions(ownerField(), me);
    await user.click(button());

    expect(sent(fetchMock)).toEqual({
      url: '/v1/orgs/acme/initiatives/i%201/workstreams/w%2F1',
      method: 'PATCH',
      // What it was changed from goes too, so that a clash can be told.
      body: { ownerUserId: me, expected: { ownerUserId: eve } },
    });
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(document.activeElement).toBe(message());
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('says there is nothing to change without a request, and takes what was saved as the new baseline', async () => {
    const fetchMock = replies(changed);
    const user = userEvent.setup();
    edit();

    await user.click(button());
    expect(message().textContent).toBe('There is nothing to change.');
    expect(fetchMock).not.toHaveBeenCalled();

    await user.type(nameField(), '!');
    await user.click(button());
    await screen.findByText('Saved.');
    await user.click(button());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(message().textContent).toBe('There is nothing to change.');
  });

  it('clears the owner with null, and removes the saved message as soon as anything is edited', async () => {
    const fetchMock = replies(changed);
    const user = userEvent.setup();
    edit();

    await user.selectOptions(ownerField(), '');
    await user.click(button());
    await screen.findByText('Saved.');
    expect(sent(fetchMock).body).toEqual({
      ownerUserId: null,
      expected: { ownerUserId: eve },
    });

    await user.type(nameField(), '!');
    expect(message().textContent).toBe('');
  });

  it('keeps a former member as the owner, labelled, and does not send the owner when only the name changes', async () => {
    const fetchMock = replies(changed);
    const user = userEvent.setup();
    edit({
      name: 'Customs',
      ownerUserId: 'f0f0f0f0-0000-4000-8000-000000000000',
    });

    expect(
      Array.from(ownerField().options).map((option) => option.text),
    ).toContain('Former member (not active)');

    await user.type(nameField(), '!');
    await user.click(button());

    expect(sent(fetchMock).body).toEqual({
      name: 'Customs!',
      expected: { name: 'Customs' },
    });
  });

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
      edit();

      await user.type(nameField(), '!');
      await user.click(button());

      expect(await screen.findByText(text)).toBeTruthy();
      expect(document.body.textContent).not.toContain('SERVER WORDS');
      expect(document.activeElement?.textContent).toBe(text);
      expect(router.refresh).not.toHaveBeenCalled();
    },
  );

  it('says it could not save when the request itself fails, and sends a signed-out visitor to sign-in', async () => {
    replies(() => Promise.reject(new TypeError('network')));
    const user = userEvent.setup();
    edit();

    await user.type(nameField(), '!');
    await user.click(button());
    expect(
      await screen.findByText(
        'We could not save this. Check your connection and try again.',
      ),
    ).toBeTruthy();
    expect(button().textContent).toBe('Save changes');

    cleanup();
    replies(apiError(401, 'unauthorized'));
    edit();
    await user.type(nameField(), '!');
    await user.click(button());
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
    edit();

    await user.type(nameField(), '!');
    await user.click(button());
    expect(button().textContent).toBe('Saving…');
    fireEvent.submit(button().closest('form') as HTMLFormElement);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    finish(new Response('{}', { status: 200 }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });
});

describe('the heading of the form', () => {
  it('names an edit for a screen reader, and is hidden from sight', () => {
    edit();

    expect(
      screen.getByRole('heading', { level: 2, name: 'Edit workstream' })
        .className,
    ).toBe('rg-visually-hidden');
  });

  it('is not there for a new one, whose page is already named', () => {
    create();

    expect(screen.queryByRole('heading')).toBeNull();
  });
});
