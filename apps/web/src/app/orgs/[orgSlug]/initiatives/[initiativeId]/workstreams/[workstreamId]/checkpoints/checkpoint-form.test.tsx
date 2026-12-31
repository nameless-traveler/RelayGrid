// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { CheckpointForm } from './checkpoint-form';

const eve = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';
const gone = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const members = [{ userId: eve, label: 'Eve' }];
const stored = {
  id: 'c1',
  initial: { title: 'Berth', dueDate: '', assigneeUserIds: [gone] },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockReset();
  router.refresh.mockReset();
});

function replies(status: number, body: unknown = {}) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const form = (checkpoint?: typeof stored) =>
  render(
    <CheckpointForm
      slug="acme"
      initiativeId="i1"
      workstreamId="w1"
      checkpoint={checkpoint}
      members={members}
    />,
  );

const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));
const title = () => screen.getByLabelText('Title');

describe('CheckpointForm', () => {
  it('creates with the chosen assignee and returns to the workstream', async () => {
    const fetchMock = replies(201);
    form();

    await userEvent.type(title(), 'Berth');
    await userEvent.click(screen.getByLabelText('Eve'));
    await press('Create checkpoint');

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/v1/orgs/acme/initiatives/i1/workstreams/w1/checkpoints',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ title: 'Berth', assigneeUserIds: [eve] }),
      }),
    );
    expect(router.replace).toHaveBeenCalledWith(
      '/orgs/acme/initiatives/i1/workstreams/w1',
    );
  });

  it('explains a blank title and focuses it, without a request', async () => {
    const fetchMock = replies(201);
    form();

    await press('Create checkpoint');

    expect(screen.getByText('Enter a title for the checkpoint.')).toBeTruthy();
    expect(document.activeElement).toBe(title());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps a former assignee listed, and sends only the change', async () => {
    const fetchMock = replies(200);
    form(stored);

    const former = screen.getByLabelText('Former member (not active)');

    expect((former as HTMLInputElement).checked).toBe(true);
    await press('Save changes');
    expect(screen.getByRole('status').textContent).toBe(
      'There is nothing to change.',
    );

    await userEvent.click(former);
    await press('Save changes');

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/v1/orgs/acme/checkpoints/c1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          assigneeUserIds: [],
          expected: { assigneeUserIds: [gone] },
        }),
      }),
    );
    expect(screen.getByRole('status').textContent).toBe('Saved.');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('focuses the assignees when the API refuses one', async () => {
    replies(400, {
      error: {
        code: 'validation_failed',
        message: 'SERVER WORDS',
        correlationId: 'c',
        fields: [{ path: 'assigneeUserIds', code: 'not_active_member' }],
      },
    });
    const { container } = form();

    await userEvent.type(title(), 'Berth');
    await press('Create checkpoint');

    expect(screen.getByRole('alert').textContent).toBe(
      'Choose current members of the organization.',
    );
    expect(document.activeElement).toBe(container.querySelector('fieldset'));
  });

  it('focuses a date the API refuses', async () => {
    replies(400, {
      error: {
        code: 'validation_failed',
        message: 'x',
        correlationId: 'c',
        fields: [{ path: 'dueDate', code: 'invalid' }],
      },
    });
    form();

    await userEvent.type(title(), 'Berth');
    fireEvent.change(screen.getByLabelText('Due date'), {
      target: { value: '2027-03-01' },
    });
    await press('Create checkpoint');

    expect(document.activeElement).toBe(screen.getByLabelText('Due date'));
  });

  it('sends a signed-out visitor to sign-in', async () => {
    replies(401);
    form(stored);

    await userEvent.type(title(), '!');
    await press('Save changes');

    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('says when the request never arrives', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    form(stored);

    await userEvent.type(title(), '!');
    await press('Save changes');

    expect(screen.getByRole('alert').textContent).toContain('could not save');
  });
});

describe('the heading of the form', () => {
  it('names an edit for a screen reader, and is hidden from sight', () => {
    form(stored);

    expect(
      screen.getByRole('heading', { level: 2, name: 'Edit checkpoint' })
        .className,
    ).toBe('rg-visually-hidden');
  });

  it('is not there for a new one, whose page is already named', () => {
    form();

    expect(screen.queryByRole('heading')).toBeNull();
  });
});
