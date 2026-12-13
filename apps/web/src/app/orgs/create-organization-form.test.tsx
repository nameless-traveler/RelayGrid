// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { CreateOrganizationForm } from './create-organization-form';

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

const nameField = () => screen.getByLabelText('Name');
const slugField = () => screen.getByLabelText(/^Slug/);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockReset();
});

describe('creating an organization', () => {
  it('works with the keyboard alone, then opens the new organization', async () => {
    const fetchMock = replies(created);
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.tab();
    expect(document.activeElement).toBe(nameField());
    await user.keyboard('Acme Delivery');
    expect((slugField() as HTMLInputElement).value).toBe('acme-delivery');
    await user.tab();
    expect(document.activeElement).toBe(slugField());
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Create organization' }),
    );
    await user.keyboard('{Enter}');

    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Created Acme Delivery');
    expect(document.activeElement).toBe(status);
    expect(
      screen
        .getByRole('link', { name: 'Open Acme Delivery' })
        .getAttribute('href'),
    ).toBe('/orgs/acme-delivery');
    expect(router.replace).toHaveBeenCalledWith('/orgs/acme-delivery');
    expect(sent(fetchMock)).toEqual({
      url: '/v1/orgs',
      method: 'POST',
      body: { name: 'Acme Delivery', slug: 'acme-delivery' },
    });
  });

  it('sends the slug the visitor typed, not the suggestion', async () => {
    const fetchMock = replies(created);
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.type(nameField(), 'Acme');
    await user.clear(slugField());
    await user.type(slugField(), 'my-team');
    await user.type(nameField(), ' Delivery');
    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );

    await screen.findByRole('status');
    expect(sent(fetchMock).body).toEqual({
      name: 'Acme Delivery',
      slug: 'my-team',
    });
  });

  it('suggests a slug from the name until the visitor edits it, and again once they empty it', async () => {
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);
    const slug = () => (slugField() as HTMLInputElement).value;

    await user.type(nameField(), 'Acme');
    expect(slug()).toBe('acme');
    await user.type(slugField(), 'x');
    await user.type(nameField(), ' Delivery');
    expect(slug()).toBe('acmex');
    await user.clear(slugField());
    expect(slug()).toBe('');
    await user.type(nameField(), ' Co');
    expect(slug()).toBe('acme-delivery-co');
  });
});

describe('a mistake before sending', () => {
  it('shows both problems, tied to their inputs, and focuses the first', async () => {
    const fetchMock = replies();
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(nameField());

    for (const [field, words] of [
      [nameField(), 'Enter a name'],
      [slugField(), 'lowercase letters'],
    ] as const) {
      const alert = document.getElementById(
        field.getAttribute('aria-describedby') ?? '',
      );

      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(alert?.getAttribute('role')).toBe('alert');
      expect(alert?.textContent).toContain(words);
    }
  });

  it('focuses the slug when only the slug is wrong', async () => {
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.type(nameField(), 'Acme');
    await user.clear(slugField());
    await user.type(slugField(), 'Acme!');
    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );

    expect(document.activeElement).toBe(slugField());
    expect(nameField().getAttribute('aria-invalid')).toBeNull();
  });

  it('clears a problem when the visitor edits its field', async () => {
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );
    await user.type(slugField(), 'acme');
    expect(slugField().getAttribute('aria-invalid')).toBeNull();
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    await user.type(nameField(), 'Acme');
    expect(nameField().getAttribute('aria-invalid')).toBeNull();
  });
});

describe('an answer that is not a success', () => {
  it('puts a taken slug next to the slug, keeps what was typed, and lets the visitor try again', async () => {
    const fetchMock = replies(apiError(409, 'slug_taken'), created);
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.type(nameField(), 'Acme');
    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );

    await screen.findByText('That slug is already in use. Choose another.');
    expect(document.activeElement).toBe(slugField());
    expect((nameField() as HTMLInputElement).value).toBe('Acme');
    expect(router.replace).not.toHaveBeenCalled();

    await user.type(slugField(), '-2');
    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );
    await screen.findByRole('status');
    expect(sent(fetchMock, 1).body).toEqual({ name: 'Acme', slug: 'acme-2' });
  });

  it('puts the API field codes next to their inputs and focuses the first', async () => {
    const fetchMock = replies(
      apiError(400, 'validation_failed', [
        { path: 'slug', code: 'invalid' },
        { path: 'name', code: 'too_big' },
      ]),
    );
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.type(nameField(), 'Acme');
    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );

    await screen.findByText(/100 characters/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/reserved/)).toBeTruthy();
    expect(document.activeElement).toBe(nameField());
  });

  it("clears a taken-slug message when the name changes the suggestion, not when the slug is the visitor's own", async () => {
    replies(apiError(409, 'slug_taken'), apiError(409, 'slug_taken'));
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);
    const submit = () =>
      user.click(screen.getByRole('button', { name: 'Create organization' }));

    await user.type(nameField(), 'Acme');
    await submit();
    await screen.findByText(/already in use/);
    await user.type(nameField(), ' 2');
    expect(slugField().getAttribute('aria-invalid')).toBeNull();

    await user.clear(slugField());
    await user.type(slugField(), 'taken');
    await submit();
    await screen.findByText(/already in use/);
    await user.type(nameField(), ' 3');
    expect(slugField().getAttribute('aria-invalid')).toBe('true');
  });

  it('drops a field problem when the visitor tries again and something else goes wrong', async () => {
    replies(apiError(409, 'slug_taken'), apiError(500, 'internal_error'));
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.type(nameField(), 'Acme');
    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );
    await screen.findByText(/already in use/);

    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );
    await screen.findByRole('alert');
    await vi.waitFor(() =>
      expect(screen.queryByText(/already in use/)).toBeNull(),
    );
    expect(slugField().getAttribute('aria-invalid')).toBeNull();
  });

  it('focuses the message again when a second try fails the same way', async () => {
    replies(apiError(500, 'internal_error'), apiError(500, 'internal_error'));
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.type(nameField(), 'Acme');
    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );
    const first = await screen.findByRole('alert');
    expect(document.activeElement).toBe(first);

    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('alert')),
    );
  });

  it('sends a visitor whose session ended back to sign in', async () => {
    replies(apiError(401, 'unauthenticated'));
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.type(nameField(), 'Acme');
    await user.click(
      screen.getByRole('button', { name: 'Create organization' }),
    );

    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/sign-in'),
    );
  });

  it.each([
    ['too many requests', apiError(429, 'rate_limited'), 'Too many attempts'],
    ['a server error', apiError(500, 'internal_error'), 'We could not create'],
    [
      'no answer',
      () => Promise.reject(new Error('offline')),
      'We could not create',
    ],
  ])(
    'shows a message that takes focus for %s, and never the server words',
    async (_name, reply, words) => {
      replies(reply);
      const user = userEvent.setup();
      render(<CreateOrganizationForm />);

      await user.type(nameField(), 'Acme');
      await user.click(
        screen.getByRole('button', { name: 'Create organization' }),
      );

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(words);
      expect(document.body.textContent).not.toContain('SERVER WORDS');
      expect(document.activeElement).toBe(alert);
      expect(router.replace).not.toHaveBeenCalled();
    },
  );

  it('sends one request while one is on its way', async () => {
    let finish: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => (finish = resolve)),
    );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<CreateOrganizationForm />);

    await user.type(nameField(), 'Acme{Enter}');
    await user.keyboard('{Enter}');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Creating…' })).toBeTruthy();
    finish(new Response('{}', { status: 201 }));
    await screen.findByRole('status');
  });
});
