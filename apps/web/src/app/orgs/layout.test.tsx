// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));

vi.mock('../../session', () => session);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

import SignedInLayout from './layout';

afterEach(() => {
  cleanup();
  session.requireUser.mockReset();
});

describe('SignedInLayout', () => {
  it('shows who is signed in and a way to sign out, above the page', async () => {
    session.requireUser.mockResolvedValue({
      id: '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11',
      email: 'ada@example.com',
      name: 'Ada',
    });

    render(await SignedInLayout({ children: <main>page</main> }));

    expect(screen.getByRole('banner').textContent).toContain(
      'Signed in as ada@example.com',
    );
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.getByRole('main').textContent).toBe('page');
  });

  it('checks the visitor first and lets the redirect to sign-in through', async () => {
    session.requireUser.mockRejectedValue(new Error('redirect:/sign-in'));

    await expect(
      SignedInLayout({ children: <main>page</main> }),
    ).rejects.toThrow('redirect:/sign-in');
  });
});
