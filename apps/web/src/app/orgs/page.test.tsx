import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));

vi.mock('../../session', () => session);

import OrganizationsPage from './page';

afterEach(() => {
  session.requireUser.mockReset();
});

// The layout does not run again when the visitor moves between pages under it
// (client navigation), so the page has to check for itself.
describe('OrganizationsPage', () => {
  it('checks the visitor before it shows anything', async () => {
    session.requireUser.mockRejectedValue(new Error('redirect:/sign-in'));

    await expect(OrganizationsPage()).rejects.toThrow('redirect:/sign-in');
  });

  it('shows the page to a signed-in visitor', async () => {
    session.requireUser.mockResolvedValue({ email: 'ada@example.com' });

    expect(await OrganizationsPage()).toBeTruthy();
    expect(session.requireUser).toHaveBeenCalledTimes(1);
  });
});
