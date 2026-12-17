import { expect, test, type Page } from '@playwright/test';

import {
  createOrganization,
  expectAccessible,
  openSignInLink,
  requestSignInLink,
  signOut,
  tabTo,
} from './steps';

// Names nobody else uses, so the tests need no cleanup and can run again.
const run = Date.now().toString(36);
const longName = 'W'.repeat(120);

/** No part of the page needs a sideways scroll (WCAG 1.4.10 reflow). */
async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

test('a member reads the initiatives page by page, with the keyboard alone and on a narrow screen', async ({
  page,
}) => {
  const slug = `list-${run}`;
  const email = `list-${run}@example.com`;

  await test.step('sign in and create an organization', async () => {
    await requestSignInLink(page, email);
    await openSignInLink(page, email);
    await createOrganization(page, `List ${run}`, slug);
    await expect(page).toHaveURL(`/orgs/${slug}`);
  });

  await test.step('an organization with no initiatives says so', async () => {
    await tabTo(page, page.getByRole('link', { name: 'Initiatives' }));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/orgs/${slug}/initiatives`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Initiatives',
    );
    await expect(page).toHaveTitle(`Initiatives · List ${run} · Relaygrid`);
    await expect(page.getByText('There are no initiatives yet.')).toBeVisible();
    await expectAccessible(page);
  });

  // There is no create screen yet, so the initiatives come from the API, as
  // the member: 26 whose names sort before the long one, one more page's worth.
  const me = (await (await page.request.get('/v1/me')).json()).user.id;
  const created = async (body: object) =>
    expect(
      (
        await page.request.post(`/v1/orgs/${slug}/initiatives`, { data: body })
      ).status(),
    ).toBe(201);

  await created({
    name: 'Initiative 01',
    status: 'active',
    startDate: '2026-01-05',
    dueDate: '2026-02-01',
    ownerUserId: me,
  });

  for (let n = 2; n <= 26; n++) {
    await created({ name: `Initiative ${String(n).padStart(2, '0')}` });
  }

  await created({ name: longName, status: 'on_hold', dueDate: '2026-03-01' });

  await test.step('the first page lists 25 in name order, with dates and the member’s own ownership', async () => {
    await page.reload();
    await expect(page.getByRole('listitem')).toHaveCount(25);

    const first = page.getByRole('listitem').first();
    await expect(first).toContainText('Initiative 01');
    await expect(first).toContainText(
      'Active · Starts 2026-01-05 · Due 2026-02-01 · Owned by you',
    );
    await expect(page.getByRole('listitem').nth(1)).toContainText(
      'Planned · No dates set',
    );
    await expect(page.getByText('Owned by you')).toHaveCount(1);
    await expectAccessible(page);
  });

  await test.step('Next page, reached with the keyboard, shows the rest and a way back', async () => {
    await tabTo(page, page.getByRole('link', { name: 'Next page' }), 40);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/initiatives\?after=/);
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.getByText('Initiative 26')).toBeVisible();
    await expect(page.getByText(longName)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Next page' })).toHaveCount(0);
    await expectAccessible(page);

    await page.getByRole('link', { name: 'First page' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/orgs/${slug}/initiatives`);
    await expect(page.getByRole('listitem')).toHaveCount(25);
  });

  await test.step('a screen 320 pixels wide needs no sideways scroll, even for one long word', async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);

    await page.getByRole('link', { name: 'Next page' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText(longName)).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step('a cursor made up by hand is a not-found page', async () => {
    const response = await page.goto(`/orgs/${slug}/initiatives?after=junk`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Page not found',
    );
  });

  await test.step('the list is closed to a signed-out visitor', async () => {
    await page.goto(`/orgs/${slug}`);
    await signOut(page);
    await page.goto(`/orgs/${slug}/initiatives`);
    await expect(page).toHaveURL('/sign-in');
  });

  await test.step('and to a signed-in visitor who is not a member, who gets the same not-found page', async () => {
    const stranger = `stranger-${run}@example.com`;

    await requestSignInLink(page, stranger);
    await openSignInLink(page, stranger);

    const response = await page.goto(`/orgs/${slug}/initiatives`);
    expect(response?.status()).toBe(404);
    await expect(page).toHaveTitle('Page not found · Relaygrid');
  });
});
