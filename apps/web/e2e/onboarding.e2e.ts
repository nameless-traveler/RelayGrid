import { expect, test } from '@playwright/test';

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

test('a new visitor signs in, creates an organization, and signs out with the keyboard alone', async ({
  page,
}) => {
  const email = `flow-${run}@example.com`;
  const name = `Flow ${run}`;

  await test.step('the sign-in page', async () => {
    await page.goto('/sign-in');
    await expect(page).toHaveTitle('Sign in · Relaygrid');
    await expectAccessible(page);
  });

  await test.step('ask for an emailed link', async () => {
    await requestSignInLink(page, email);
    await expectAccessible(page);
  });

  await test.step('open the link: a visitor with no organization is offered the form', async () => {
    await openSignInLink(page, email);
    await expect(page).toHaveURL('/orgs');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Organizations',
    );
    await expectAccessible(page);
  });

  await test.step('an empty form is refused next to its inputs, with focus on the first', async () => {
    await tabTo(page, page.getByLabel('Name', { exact: true }));
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
    await expect(page.getByLabel('Name', { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(page.getByLabel(/^Slug/)).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expectAccessible(page);
  });

  await test.step('create the organization', async () => {
    await createOrganization(page, name);
    await expect(page).toHaveURL(`/orgs/flow-${run}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await expect(page.getByText('Your role: owner.')).toBeVisible();
    await expect(page).toHaveTitle(`${name} · Relaygrid`);
    await expectAccessible(page);
  });

  await test.step('with a second organization, /orgs lists both and the first has a way back', async () => {
    // The page offers no form once a visitor has one organization, so the
    // second comes through the API, as an invitation would give it.
    const second = await page.request.post('/v1/orgs', {
      data: { name: `${name} two`, slug: `flow-${run}-2` },
    });
    expect(second.status()).toBe(201);

    await page.goto('/orgs');
    await expect(page).toHaveURL('/orgs');
    await expect(
      page.getByRole('list', { name: 'Your organizations' }).getByRole('link'),
    ).toHaveText([name, `${name} two`]);
    await expectAccessible(page);

    await page.getByRole('link', { name: `${name} two` }).click();
    await expect(page).toHaveURL(`/orgs/flow-${run}-2`);
    await page.getByRole('link', { name: 'Your organizations' }).click();
    await expect(page).toHaveURL('/orgs');
  });

  await test.step('sign out', async () => {
    await signOut(page);
    await expectAccessible(page);
  });

  await test.step('the organization is closed to a signed-out visitor', async () => {
    await page.goto(`/orgs/flow-${run}`);
    await expect(page).toHaveURL('/sign-in');
  });
});

test('a slug that is taken is reported next to the slug and can be changed', async ({
  page,
}) => {
  const slug = `taken-${run}`;

  await requestSignInLink(page, `first-${run}@example.com`);
  await openSignInLink(page, `first-${run}@example.com`);
  await createOrganization(page, 'First owner', slug);
  await expect(page).toHaveURL(`/orgs/${slug}`);
  await signOut(page);

  await requestSignInLink(page, `second-${run}@example.com`);
  await openSignInLink(page, `second-${run}@example.com`);
  await createOrganization(page, 'Second owner', slug);

  const slugField = page.getByLabel(/^Slug/);
  await expect(page.getByText('That slug is already in use.')).toBeVisible();
  await expect(slugField).toBeFocused();
  await expect(slugField).toHaveAttribute('aria-invalid', 'true');
  await expectAccessible(page);

  await page.keyboard.press('End');
  await page.keyboard.type('-2');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`/orgs/${slug}-2`);
});

test('a page that does not exist says so and is accessible', async ({
  page,
}) => {
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle('Page not found · Relaygrid');
  await expectAccessible(page);
});
