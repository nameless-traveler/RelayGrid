import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';

import { signInLinkFor } from './mailpit';

/** Press Tab until `target` has focus, so the test also proves it can be reached with the keyboard. */
export async function tabTo(page: Page, target: Locator, limit = 10) {
  for (let presses = 0; presses < limit; presses++) {
    await page.keyboard.press('Tab');

    if (
      await target.evaluate((element) => element === document.activeElement)
    ) {
      return;
    }
  }

  throw new Error(`Tab did not reach the control in ${limit} presses.`);
}

const wcag22aa = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** The page as it is now, in light and in dark, has no WCAG 2.2 AA violation that axe can find. */
export async function expectAccessible(page: Page) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });

    const { violations } = await new AxeBuilder({ page })
      .withTags(wcag22aa)
      .analyze();

    expect(
      violations.map((v) => ({ rule: v.id, at: v.nodes.map((n) => n.target) })),
      `axe violations in ${colorScheme} mode`,
    ).toEqual([]);
  }

  await page.emulateMedia({ colorScheme: 'light' });
  await expectTargets(page);
}

/**
 * Everything to press is at least 24px each way (WCAG 2.5.8). axe lets a small
 * target pass when nothing is near it; we do not. A tick box is pressed by its
 * label too.
 */
async function expectTargets(page: Page) {
  const small = await page
    .locator('a[href], button, input:not([type="hidden"]), select, textarea')
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
        const target = element.matches('[type="checkbox"], [type="radio"]')
          ? (element.closest('label') ?? element)
          : element;
        const { width, height } = target.getBoundingClientRect();
        const shown = width > 0 && height > 0;

        return shown && (width < 24 || height < 24)
          ? [`${element.outerHTML.slice(0, 80)} ${width}x${height}`]
          : [];
      }),
    );

  expect(small, 'targets under 24px').toEqual([]);
}

/** No part of the page needs a sideways scroll (WCAG 1.4.10 reflow). */
export async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

/**
 * A heading a screen reader can move to and nobody sees: it is in the page, and
 * its box is one pixel (the policy would refuse an inline style, so this shows
 * the stylesheet hides it).
 */
export async function expectHeadingForScreenReaders(page: Page, name: string) {
  const heading = page.getByRole('heading', { level: 2, name, exact: true });

  await expect(heading).toHaveCount(1);
  expect(await heading.boundingBox()).toMatchObject({ width: 1, height: 1 });
}

/** Ask for a sign-in link with the keyboard alone and wait for the "Check your email" state. */
export async function requestSignInLink(page: Page, email: string) {
  await page.goto('/sign-in');
  await tabTo(page, page.getByLabel('Email'));
  await page.keyboard.type(email);
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Check your email' }),
  ).toBeVisible();
  // Focus moves to the confirmation so a screen reader announces it.
  await expect(page.getByRole('status')).toBeFocused();
}

/** Open the link from the email, as clicking it in a mail client would. */
export async function openSignInLink(page: Page, email: string) {
  await page.goto(await signInLinkFor(email));
}

/** Fill in and send the create-organization form with the keyboard alone. */
export async function createOrganization(
  page: Page,
  name: string,
  slug?: string,
) {
  await tabTo(page, page.getByLabel('Name', { exact: true }));
  await page.keyboard.type(name);
  await page.keyboard.press('Tab');
  await expect(page.getByLabel(/^Slug/)).toBeFocused();

  if (slug !== undefined) {
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(slug);
  }

  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('button', { name: 'Create organization' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
}

/** Press the Sign out button with the keyboard alone. */
export async function signOut(page: Page) {
  await tabTo(page, page.getByRole('button', { name: 'Sign out' }));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/sign-in?signed-out=1');
  await expect(page.getByRole('status')).toBeFocused();
}
