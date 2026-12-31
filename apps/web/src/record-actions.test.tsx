// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { checkCommands, decisionCommandsFor } from './readiness-shared';
import { RecordActions } from './record-actions';
import { RecordForm } from './record-editor';

const fetched = vi.fn();
vi.stubGlobal('fetch', fetched);

const answer = (status: number) =>
  fetched.mockResolvedValue(new Response(null, { status }));
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const said = (text: string) =>
  vi.waitFor(() => expect(screen.getByRole('status').textContent).toBe(text));
const alerted = (text: RegExp) =>
  vi.waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(text));

afterEach(() => {
  cleanup();
  fetched.mockReset();
  router.replace.mockReset();
  router.refresh.mockReset();
});

const seenAt = '2027-01-01T10:00:00.000Z';

const actions = () =>
  render(
    <RecordActions
      url="/v1/x/k1"
      noun="check"
      backHref="/back"
      commands={checkCommands('pending')}
      updatedAt={seenAt}
    />,
  );

const typeVersion = (value: string) => {
  const input = screen.getByLabelText(
    'Tested version or commit',
  ) as HTMLInputElement;
  fireEvent.change(input, { target: { value } });

  return input;
};

describe('RecordActions', () => {
  it('posts a command with no body, says so, and reads the page again', async () => {
    answer(200);
    render(
      <RecordActions
        url="/v1/x/d1"
        noun="decision"
        backHref="/back"
        commands={decisionCommandsFor('open')}
        updatedAt={seenAt}
      />,
    );
    press('Mark decided');

    await said('The decision is marked decided.');
    expect(fetched).toHaveBeenCalledWith('/v1/x/d1/decide', { method: 'POST' });
    expect(router.refresh).toHaveBeenCalled();
  });

  it('sends what was tested with a result, then empties the fields', async () => {
    answer(200);
    actions();
    const version = typeVersion(' a1b2 ');
    press('Mark passed');

    await said('The check is marked passed.');
    expect(fetched).toHaveBeenCalledWith('/v1/x/k1/pass', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ testedVersion: 'a1b2' }),
    });
    expect(version.value).toBe('');
  });

  it('sends nothing without a version, or with a note that is too long', () => {
    actions();
    press('Mark passed');
    expect(
      screen.getByText('Enter the version or commit that was tested.'),
    ).toBeTruthy();

    typeVersion('a1b2');
    fireEvent.change(
      screen.getByLabelText('What was tested, and the stage of development'),
      { target: { value: 'x'.repeat(501) } },
    );
    press('Mark failed');
    expect(screen.getByText('Use 500 characters or fewer.')).toBeTruthy();
    expect(fetched).not.toHaveBeenCalled();
  });

  it('offers no delete to someone who may only record a result', () => {
    render(
      <RecordActions
        url="/v1/x/k1"
        noun="check"
        backHref="/back"
        commands={checkCommands('pending')}
        updatedAt={seenAt}
        canDelete={false}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Delete check' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark passed' })).toBeTruthy();
  });

  it('deletes only after a second press, with no body, saying what it has seen, and goes back', async () => {
    answer(204);
    actions();
    press('Delete check');
    expect(fetched).not.toHaveBeenCalled();
    press('Keep the check');
    press('Delete check');
    press('Confirm delete');

    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/back'),
    );
    expect(fetched).toHaveBeenCalledWith(
      `/v1/x/k1?unchangedSince=${encodeURIComponent(seenAt)}`,
      { method: 'DELETE' },
    );
  });

  it('gives focus back to the delete button after “Keep the check”', () => {
    actions();
    press('Delete check');
    screen.getByRole('button', { name: 'Keep the check' }).focus();
    press('Keep the check');

    expect(document.activeElement?.textContent).toBe('Delete check');
  });

  it('shows the latest after a change made elsewhere', async () => {
    answer(409);
    actions();
    typeVersion('a1b2');
    press('Mark failed');

    await said(
      'This changed since the page was loaded. It now shows the latest.',
    );
    expect(router.refresh).toHaveBeenCalled();
  });

  it.each([
    [403, /Only owners and operators/],
    [404, /could not find/],
    [500, /could not save/],
  ])('explains a %s', async (status, text) => {
    answer(status);
    actions();
    typeVersion('a1b2');
    press('Mark passed');

    await alerted(text);
  });

  it('sends a signed-out visitor to sign-in, and explains a lost connection', async () => {
    answer(401);
    actions();
    typeVersion('a1b2');
    press('Mark passed');
    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/sign-in'),
    );

    fetched.mockRejectedValue(new Error('offline'));
    press('Mark passed');
    await alerted(/could not save/);
  });
});

const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const members = [{ userId: me, label: 'Ada' }];
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('RecordForm', () => {
  const create = () =>
    render(
      <RecordForm
        type="decision"
        url="/v1/x/decisions"
        backHref="/back"
        members={members}
      />,
    );
  const change = () =>
    render(
      <RecordForm
        type="check"
        url="/v1/x/k1"
        backHref="/back"
        initial={{ title: 'Login', ownerUserId: '', dueDate: '' }}
        members={members}
      />,
    );

  it('creates with what was filled in and goes back', async () => {
    answer(201);
    create();
    type('Title', 'Which berth');
    type('Owner', me);
    type('Due date', '2026-02-01');
    press('Create decision');

    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/back'),
    );
    expect(fetched).toHaveBeenCalledWith('/v1/x/decisions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Which berth',
        ownerUserId: me,
        dueDate: '2026-02-01',
      }),
    });
  });

  it('keeps focus on a blank title and sends nothing', () => {
    create();
    press('Create decision');

    expect(screen.getByText('Enter a title.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Title'));
    expect(fetched).not.toHaveBeenCalled();
  });

  it('saves a change once, and then has nothing to change', async () => {
    answer(200);
    change();
    expect(screen.queryByLabelText('Due date')).toBeNull();
    type('Title', 'Sign-up');
    press('Save changes');
    await said('Saved.');
    expect(router.refresh).toHaveBeenCalled();

    press('Save changes');
    await said('There is nothing to change.');
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('puts a refused owner next to the owner, and explains other failures', async () => {
    fetched.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'validation_failed',
            message: 'x',
            correlationId: 'y',
            fields: [
              { path: 'ownerUserId', code: 'not_active_member', message: '' },
            ],
          },
        }),
        { status: 400 },
      ),
    );
    change();
    type('Owner', me);
    press('Save changes');
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Owner')),
    );

    answer(403);
    press('Save changes');
    await alerted(/Only owners and operators/);

    answer(401);
    press('Save changes');
    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/sign-in'),
    );

    fetched.mockRejectedValue(new Error('offline'));
    press('Save changes');
    await alerted(/could not save/);
  });
});

describe('the heading of a record form', () => {
  const shown = (type: 'check' | 'decision', edit: boolean) =>
    render(
      <RecordForm
        type={type}
        url="/v1/x/r1"
        backHref="/back"
        initial={
          edit ? { title: 'Login', ownerUserId: '', dueDate: '' } : undefined
        }
        members={members}
      />,
    );

  it.each(['check', 'decision'] as const)(
    'names the edit of a %s for a screen reader, hidden from sight',
    (type) => {
      shown(type, true);

      expect(
        screen.getByRole('heading', { level: 2, name: `Edit ${type}` })
          .className,
      ).toBe('rg-visually-hidden');
    },
  );

  it('is not there for a new one, whose page is already named', () => {
    shown('check', false);

    expect(screen.queryByRole('heading')).toBeNull();
  });
});
