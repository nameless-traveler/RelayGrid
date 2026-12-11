// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import ErrorPage from './error';

afterEach(() => {
  cleanup();
  router.refresh.mockClear();
});

describe('ErrorPage', () => {
  it('puts focus on the heading and never shows the error', () => {
    render(
      <ErrorPage
        error={new Error('connect ECONNREFUSED 127.0.0.1:4000')}
        reset={vi.fn()}
      />,
    );

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('Something went wrong');
    expect(document.activeElement).toBe(heading);
    expect(document.body.textContent).not.toContain('ECONNREFUSED');
  });

  it('tries again with the keyboard, asking the server for the page again', async () => {
    const reset = vi.fn();
    const user = userEvent.setup();
    render(<ErrorPage error={new Error('x')} reset={reset} />);

    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Try again' }),
    );
    await user.keyboard('{Enter}');

    expect(reset).toHaveBeenCalledTimes(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
