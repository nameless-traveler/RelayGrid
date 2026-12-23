// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { CheckpointCommands } from './checkpoint-commands';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockReset();
  router.refresh.mockReset();
});

function replies(status: number) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response('{}', { status })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const show = (status: 'not_started' | 'completed' = 'not_started') =>
  render(<CheckpointCommands slug="acme" checkpointId="c1" status={status} />);
const complete = () =>
  userEvent.click(screen.getByRole('button', { name: 'Complete' }));
const buttons = () =>
  screen.getAllByRole('button').map((button) => button.textContent);

describe('CheckpointCommands', () => {
  it('offers the commands that change the status it has', () => {
    show();
    expect(buttons()).toEqual(['Start', 'Complete', 'Cancel checkpoint']);
    cleanup();
    show('completed');
    expect(buttons()).toEqual(['Reopen']);
  });

  it('posts with no body or content type, says what happened, and reads the page again', async () => {
    const fetchMock = replies(200);
    show();

    await complete();

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/v1/orgs/acme/checkpoints/c1/complete',
      { method: 'POST' },
    );
    expect(screen.getByRole('status').textContent).toBe(
      'The checkpoint is completed.',
    );
    expect(document.activeElement).toBe(screen.getByRole('status'));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('reads the page again when the checkpoint had changed', async () => {
    replies(409);
    show();

    await complete();

    expect(screen.getByRole('status').textContent).toContain('changed since');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('sends a signed-out visitor to sign-in', async () => {
    replies(401);
    show();

    await complete();

    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it.each([
    [403, 'Only owners and operators'],
    [500, 'could not save'],
  ])('explains a %s', async (status, text) => {
    replies(status);
    show();

    await complete();

    expect(screen.getByText(new RegExp(text))).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('explains a request that never arrives', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    show();

    await complete();

    expect(screen.getByText(/could not save/)).toBeTruthy();
  });
});
