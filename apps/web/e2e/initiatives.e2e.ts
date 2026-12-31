import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import {
  createOrganization,
  expectAccessible,
  expectHeadingForScreenReaders,
  expectNoSidewaysScroll,
  openSignInLink,
  requestSignInLink,
  signOut,
  tabTo,
} from './steps';

// Names nobody else uses, so the tests need no cleanup and can run again.
const run = Date.now().toString(36);
const longName = 'W'.repeat(120);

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
    // Only the query changed, and the link that was followed is gone.
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expectAccessible(page);

    await page.getByRole('link', { name: 'First page' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/orgs/${slug}/initiatives`);
    await expect(page.getByRole('listitem')).toHaveCount(25);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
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

test('an owner creates an initiative, then opens and changes it, with the keyboard alone, and a mistake is explained next to its field', async ({
  page,
}) => {
  const slug = `new-${run}`;
  const email = `new-${run}@example.com`;

  await test.step('sign in, create an organization, and reach the form from the list', async () => {
    await requestSignInLink(page, email);
    await openSignInLink(page, email);
    await createOrganization(page, `New ${run}`, slug);
    await expect(page).toHaveURL(`/orgs/${slug}`);
    await page.goto(`/orgs/${slug}/initiatives`);

    await tabTo(page, page.getByRole('link', { name: 'New initiative' }));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/orgs/${slug}/initiatives/new`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'New initiative',
    );
    await expect(page).toHaveTitle('New initiative · Relaygrid');
    await expectAccessible(page);
  });

  await test.step('submitting nothing explains the name and leaves focus on it', async () => {
    await page.getByRole('button', { name: 'Create initiative' }).click();
    await expect(page.locator('.rg-form-error')).toHaveText(
      'Enter a name for the initiative.',
    );
    await expect(page.getByLabel('Name')).toBeFocused();
    await expect(page.getByLabel('Name')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expectAccessible(page);
  });

  await test.step('the keyboard fills the name and chooses a status, and a due date before the start is explained at the due date', async () => {
    await page.keyboard.type('Dock upgrade');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Status')).toBeFocused();
    await page.keyboard.type('Act');
    await expect(page.getByLabel('Status')).toHaveValue('active');

    await page.getByLabel('Start date (optional)').fill('2026-02-01');
    await page.getByLabel('Due date (optional)').fill('2026-01-31');
    await page.keyboard.press('Enter');

    await expect(page.locator('.rg-form-error')).toHaveText(
      'The due date cannot be before the start date.',
    );
    await expect(page.getByLabel('Due date (optional)')).toBeFocused();
    await expectAccessible(page);
  });

  await test.step('the form and its messages fit a screen 320 pixels wide', async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step('fixing the date and pressing Enter creates it and opens the list with it', async () => {
    await page.getByLabel('Due date (optional)').fill('2026-03-01');
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(`/orgs/${slug}/initiatives`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Initiatives',
    );
    await expect(page.getByRole('listitem')).toHaveCount(1);
    await expect(page.getByRole('listitem')).toContainText('Dock upgrade');
    await expect(page.getByRole('listitem')).toContainText(
      'Active · Starts 2026-02-01 · Due 2026-03-01',
    );
    await expectAccessible(page);
  });

  let detailUrl = '';

  await test.step('the name in the list opens the initiative, reached by the keyboard', async () => {
    await tabTo(page, page.getByRole('link', { name: 'Dock upgrade' }));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(
      new RegExp(`/orgs/${slug}/initiatives/[0-9a-f-]{36}$`),
    );
    detailUrl = page.url();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Dock upgrade',
    );
    await expect(page).toHaveTitle(`Dock upgrade · New ${run} · Relaygrid`);
    await expectHeadingForScreenReaders(page, 'Edit initiative');
    await expect(page.getByLabel('Status')).toHaveValue('active');
    await expect(page.getByLabel('Start date (optional)')).toHaveValue(
      '2026-02-01',
    );
    await expect(page.getByLabel('Due date (optional)')).toHaveValue(
      '2026-03-01',
    );
    await expect(page.getByLabel('Owner')).toHaveValue('');
    await expectAccessible(page);
  });

  await test.step('saving with nothing changed says so, without a request', async () => {
    let sent = 0;
    page.on('request', (request) => {
      if (request.method() === 'PATCH') sent++;
    });

    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('status')).toHaveText(
      'There is nothing to change.',
    );
    await expect(page.getByRole('status')).toBeFocused();
    expect(sent).toBe(0);
  });

  await test.step('a due date before the start is explained at the due date', async () => {
    await page.getByLabel('Due date (optional)').fill('2026-01-31');
    await page.getByRole('button', { name: 'Save changes' }).click();

    await expect(page.locator('.rg-form-error')).toHaveText(
      'The due date cannot be before the start date.',
    );
    await expect(page.getByLabel('Due date (optional)')).toBeFocused();
    await expectAccessible(page);
  });

  await test.step('the keyboard changes the name, the status and the owner, and the Save button saves them', async () => {
    await page.getByLabel('Due date (optional)').fill('2026-03-01');
    await page.getByLabel('Name').focus();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Dock rebuild');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Status')).toBeFocused();
    await page.keyboard.type('Comp');
    await expect(page.getByLabel('Status')).toHaveValue('completed');
    await page.getByLabel('Owner').focus();
    await page
      .getByLabel('Owner')
      .selectOption({ label: `${email} (${email})` });
    // Enter does not submit from a list of choices, so Tab to the button.
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'Save changes' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page.getByRole('status')).toHaveText('Saved.');
    await expect(page.getByRole('status')).toBeFocused();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Dock rebuild',
    );
    await expect(page).toHaveTitle(`Dock rebuild · New ${run} · Relaygrid`);
    await expectAccessible(page);
  });

  await test.step('the page, reloaded, holds what was saved, and fits a screen 320 pixels wide', async () => {
    await page.reload();
    await expect(page.getByLabel('Name')).toHaveValue('Dock rebuild');
    await expect(page.getByLabel('Status')).toHaveValue('completed');
    await expect(page.getByLabel('Owner')).not.toHaveValue('');

    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step('the way back leads to the list, which shows the change and the owner as "Owned by you"', async () => {
    await tabTo(page, page.getByRole('link', { name: 'Initiatives' }));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/orgs/${slug}/initiatives`);
    await expect(page.getByRole('listitem')).toContainText('Dock rebuild');
    await expect(page.getByRole('listitem')).toContainText(
      'Completed · Starts 2026-02-01 · Due 2026-03-01 · Owned by you',
    );
  });

  await test.step('an id that is not an initiative here is a not-found page', async () => {
    const response = await page.goto(
      `/orgs/${slug}/initiatives/00000000-0000-4000-8000-000000000000`,
    );
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Page not found',
    );

    const junk = await page.goto(`/orgs/${slug}/initiatives/junk`);
    expect(junk?.status()).toBe(404);
  });

  await test.step('a signed-out visitor is sent to sign-in', async () => {
    await page.goto(`/orgs/${slug}`);
    await signOut(page);
    await page.goto(detailUrl);
    await expect(page).toHaveURL('/sign-in');
  });
});

test('an owner adds a workstream to an initiative, opens it, and changes it, with the keyboard alone', async ({
  page,
}) => {
  const slug = `ws-${run}`;
  const email = `ws-${run}@example.com`;
  let initiativeUrl = '';
  let initiativeId = '';

  // Makes an initiative through the API, as the signed-in member, and says
  // what the API answered if it did not create one.
  const madeInitiative = async (name: string) => {
    const response = await page.request.post(`/v1/orgs/${slug}/initiatives`, {
      data: { name },
    });
    expect(response.status(), await response.text()).toBe(201);
    return ((await response.json()) as { initiative: { id: string } })
      .initiative.id;
  };

  await test.step('sign in, make an initiative, and see that it has no workstreams', async () => {
    await requestSignInLink(page, email);
    await openSignInLink(page, email);
    await createOrganization(page, `Streams ${run}`, slug);
    // The organization must exist before the API is used for it.
    await expect(page).toHaveURL(`/orgs/${slug}`);

    initiativeId = await madeInitiative('Dock upgrade');
    initiativeUrl = `/orgs/${slug}/initiatives/${initiativeId}`;
    await page.goto(initiativeUrl);

    await expect(
      page.getByRole('heading', { level: 2, name: 'Workstreams' }),
    ).toBeVisible();
    await expect(page.getByText('There are no workstreams yet.')).toBeVisible();
    await expectAccessible(page);
  });

  await test.step('the link to add one is reached by the keyboard, and a blank name is explained', async () => {
    // The initiative's own form comes first, so the link is a few presses on.
    await tabTo(page, page.getByRole('link', { name: 'New workstream' }), 25);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${initiativeUrl}/workstreams/new`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'New workstream',
    );
    await expect(page).toHaveTitle(`New workstream · Dock upgrade · Relaygrid`);

    await page.getByRole('button', { name: 'Create workstream' }).click();
    await expect(page.locator('.rg-form-error')).toHaveText(
      'Enter a name for the workstream.',
    );
    await expect(page.getByLabel('Name')).toBeFocused();
    await expectAccessible(page);
  });

  await test.step('a name and an owner create it, and the initiative lists it as "Owned by you"', async () => {
    await page.getByLabel('Name').fill('Customs');
    await page.getByLabel('Owner').focus();
    await page
      .getByLabel('Owner')
      .selectOption({ label: `${email} (${email})` });
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'Create workstream' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(initiativeUrl);
    await expect(page.getByRole('listitem')).toContainText('Customs');
    await expect(page.getByRole('listitem')).toContainText('Owned by you');
  });

  await test.step('the name opens the workstream, and saving with nothing changed says so', async () => {
    await tabTo(page, page.getByRole('link', { name: 'Customs' }), 25);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(
      new RegExp(`${initiativeUrl}/workstreams/[0-9a-f-]{36}$`),
    );
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customs');
    await expect(page).toHaveTitle('Customs · Dock upgrade · Relaygrid');
    await expectHeadingForScreenReaders(page, 'Edit workstream');
    await expect(page.getByLabel('Owner')).not.toHaveValue('');
    await expectAccessible(page);

    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('status')).toHaveText(
      'There is nothing to change.',
    );
  });

  await test.step('a new name is saved, the heading follows, and it fits 320 pixels', async () => {
    await page.getByLabel('Name').fill('Customs clearance');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('status')).toHaveText('Saved.');
    await expect(page.getByRole('status')).toBeFocused();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Customs clearance',
    );

    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step('the breadcrumb leads back to the initiative, which lists the new name', async () => {
    await tabTo(
      page,
      page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .getByRole('link', { name: 'Dock upgrade' }),
    );
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(initiativeUrl);
    await expect(page.getByRole('listitem')).toContainText('Customs clearance');
  });

  await test.step('a workstream that is not this initiative’s is a not-found page', async () => {
    const otherId = await madeInitiative('Yard rebuild');
    const response = await page.goto(
      `/orgs/${slug}/initiatives/${otherId}/workstreams/00000000-0000-4000-8000-000000000000`,
    );

    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Page not found',
    );
  });

  await test.step('a signed-out visitor is sent to sign-in', async () => {
    await page.goto(`/orgs/${slug}`);
    await signOut(page);
    await page.goto(`${initiativeUrl}/workstreams/new`);
    await expect(page).toHaveURL('/sign-in');
  });
});

test('an owner adds a checkpoint, changes it and its status with the keyboard alone, and sees what blocks it', async ({
  page,
}) => {
  const slug = `cp-${run}`;
  const email = `cp-${run}@example.com`;
  const status = page.getByRole('status').first();
  const fact = (value: string) =>
    page.getByRole('definition').filter({ hasText: value });

  // Makes a record through the API, as the signed-in member, and gives it back.
  const made = async <Body>(path: string, data: object): Promise<Body> => {
    const response = await page.request.post(`/v1/orgs/${slug}/${path}`, {
      data,
    });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()) as Body;
  };
  const stream = async (initiative: string, workstream: string) => {
    const { id: initiativeId } = (
      await made<{ initiative: { id: string } }>('initiatives', {
        name: initiative,
      })
    ).initiative;
    const { id } = (
      await made<{ workstream: { id: string } }>(
        `initiatives/${initiativeId}/workstreams`,
        { name: workstream },
      )
    ).workstream;
    return {
      url: `/orgs/${slug}/initiatives/${initiativeId}/workstreams/${id}`,
      checkpoints: `initiatives/${initiativeId}/workstreams/${id}/checkpoints`,
    };
  };

  let dock = { url: '', checkpoints: '' };
  let yard = { url: '', checkpoints: '' };
  let checkpointUrl = '';

  await test.step('sign in and see a workstream with no checkpoints', async () => {
    await requestSignInLink(page, email);
    await openSignInLink(page, email);
    await createOrganization(page, `Points ${run}`, slug);
    await expect(page).toHaveURL(`/orgs/${slug}`);

    dock = await stream('Dock upgrade', 'Customs');
    yard = await stream('Yard rebuild', 'Paving');
    await page.goto(dock.url);

    await expect(page.getByText('There are no checkpoints yet.')).toBeVisible();
    await expectAccessible(page);
  });

  await test.step('a blank title is explained, then a title, date and assignee create it', async () => {
    await tabTo(page, page.getByRole('link', { name: 'New checkpoint' }), 25);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${dock.url}/checkpoints/new`);
    await expect(page).toHaveTitle('New checkpoint · Customs · Relaygrid');

    await page.getByRole('button', { name: 'Create checkpoint' }).click();
    await expect(page.locator('.rg-form-error')).toHaveText(
      'Enter a title for the checkpoint.',
    );
    await expect(page.getByLabel('Title')).toBeFocused();
    await expectAccessible(page);

    await page.keyboard.type('Scanner installed');
    await page.getByLabel('Due date').fill('2027-03-01');
    await tabTo(page, page.getByLabel(`${email} (${email})`));
    await page.keyboard.press('Space');
    await tabTo(page, page.getByRole('button', { name: 'Create checkpoint' }));
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(dock.url);
    await expect(page.getByRole('listitem')).toContainText(
      'Not started, due 2027-03-01',
    );
  });

  await test.step('it opens, with no dependencies, and a new title is saved', async () => {
    await tabTo(
      page,
      page.getByRole('link', { name: 'Scanner installed' }),
      25,
    );
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Scanner installed',
    );
    checkpointUrl = new URL(page.url()).pathname;
    await expect(page).toHaveTitle('Scanner installed · Customs · Relaygrid');
    await expectHeadingForScreenReaders(page, 'Edit checkpoint');
    await expect(page.getByText('There are no dependencies.')).toBeVisible();
    await expect(page.getByLabel(`${email} (${email})`)).toBeChecked();
    await expectAccessible(page);

    await page.getByLabel('Title').fill('Scanner tested');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Saved.')).toBeFocused();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Scanner tested',
    );
  });

  await test.step('a title changed meanwhile is not overwritten without asking', async () => {
    const id = checkpointUrl.split('/').pop();
    const title = page.getByLabel('Title');
    const heading = page.getByRole('heading', { level: 1 });
    const warning = page
      .getByRole('alert')
      .filter({ hasText: 'Someone else changed this' });
    // Saved through the API, as someone else would while the page is open.
    const theySave = async (theirs: string) => {
      const response = await page.request.patch(
        `/v1/orgs/${slug}/checkpoints/${id}`,
        { data: { title: theirs } },
      );
      expect(response.status()).toBe(200);
      // The open page picks it up, and the typed title stays.
      await expect(heading).toHaveText(theirs, { timeout: 15_000 });
    };

    await title.fill('Scanner mine');
    await theySave('Scanner theirs');
    await expect(title).toHaveValue('Scanner mine');
    await title.press('Enter');
    await expect(warning).toBeFocused();
    await expect(warning).toContainText('nothing was saved');
    await expect(warning).toContainText('Title is now “Scanner theirs”.');
    await expect(warning).toContainText('check with another owner or operator');
    await expectAccessible(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(page);
    await page.setViewportSize({ width: 1280, height: 720 });

    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Save mine' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'Use theirs' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(title).toHaveValue('Scanner theirs');
    await expect(
      page.getByText('Their values are in the form.', { exact: false }),
    ).toBeFocused();
    await expect(warning).toHaveCount(0);

    await title.fill('Scanner tested');
    await theySave('Scanner theirs again');
    await title.press('Enter');
    await expect(warning).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Saved.')).toBeFocused();
    await expect(heading).toHaveText('Scanner tested');
  });

  await test.step('the keyboard starts, completes and reopens it', async () => {
    for (const [button, message, now] of [
      ['Start', 'The checkpoint is started.', 'In progress'],
      ['Complete', 'The checkpoint is completed.', 'Completed'],
      ['Reopen', 'The checkpoint is reopened.', 'In progress'],
    ] as const) {
      await page.getByRole('button', { name: button }).focus();
      await page.keyboard.press('Enter');
      await expect(status).toHaveText(message);
      await expect(status).toBeFocused();
      await expect(fact(now)).toBeVisible();
    }

    await expectAccessible(page);
  });

  await test.step('a blocker in another initiative is listed, links to it, and fits 320 pixels', async () => {
    const survey = (
      await made<{ checkpoint: { id: string } }>(yard.checkpoints, {
        title: longName,
      })
    ).checkpoint.id;
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole('button', { name: 'Add a dependency' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Relation')).toBeFocused();
    await page
      .getByLabel('Initiative', { exact: true })
      .selectOption({ label: 'Yard rebuild' });
    await page
      .getByLabel('Workstream', { exact: true })
      .selectOption({ label: 'Paving' });
    await page.getByLabel('Checkpoint', { exact: true }).selectOption(survey);
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Add dependency' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Dependency added.')).toBeFocused();
    await expect(
      page.getByRole('heading', { level: 3, name: 'Blocked by' }),
    ).toBeVisible();
    await expect(page.getByText('Yard rebuild, Paving')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 720 });

    await page
      .getByRole('region', { name: 'Blocked by' })
      .getByRole('link', { name: longName })
      .focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${yard.url}/checkpoints/${survey}`);
    await expect(
      page.getByRole('heading', { level: 3, name: 'Blocks' }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Scanner tested' }),
    ).toBeVisible();
  });

  await test.step('the same edge the other way is refused as a loop, then it is removed', async () => {
    await page.getByRole('button', { name: 'Add a dependency' }).click();
    await page
      .getByLabel('Initiative', { exact: true })
      .selectOption({ label: 'Dock upgrade' });
    await page
      .getByLabel('Workstream', { exact: true })
      .selectOption({ label: 'Customs' });
    await page
      .getByLabel('Checkpoint', { exact: true })
      .selectOption(checkpointUrl.split('/').pop()!);
    await page.getByRole('button', { name: 'Add dependency' }).click();
    await expect(page.locator('.rg-form-error')).toContainText('make a loop');
    await expectAccessible(page);

    await page
      .getByRole('button', { name: 'Remove dependency on Scanner tested' })
      .focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Dependency removed.')).toBeFocused();
    await expect(page.getByText('There are no dependencies.')).toBeVisible();
  });

  await test.step('a checkpoint under another workstream is not found, and signed out goes to sign-in', async () => {
    const response = await page.goto(
      `${yard.url}/checkpoints/${checkpointUrl.split('/').pop()}`,
    );
    expect(response?.status()).toBe(404);

    await page.goto(`/orgs/${slug}`);
    await signOut(page);
    await page.goto(checkpointUrl);
    await expect(page).toHaveURL('/sign-in');
  });
});

test('an owner records readiness checks and a decision, and sees why the work is blocked or at risk', async ({
  page,
}) => {
  const slug = `rd-${run}`;
  const email = `rd-${run}@example.com`;
  const summary = page.getByRole('region', { name: 'Readiness', exact: true });
  const reasons = page.getByRole('list', { name: 'Reasons' });
  // The first message of a record's page belongs to its buttons.
  const said = page.getByRole('status').first();
  const press = async (name: string) => {
    await page.getByRole('button', { name, exact: true }).focus();
    await page.keyboard.press('Enter');
  };
  const made = async (path: string, key: string, data: object) => {
    const response = await page.request.post(`/v1/orgs/${slug}/${path}`, {
      data,
    });
    expect(response.status(), await response.text()).toBe(201);
    return ((await response.json()) as Record<string, { id: string }>)[key]!.id;
  };

  await requestSignInLink(page, email);
  await openSignInLink(page, email);
  await createOrganization(page, `Ready ${run}`, slug);
  await expect(page).toHaveURL(`/orgs/${slug}`);

  const initiative = await made('initiatives', 'initiative', {
    name: 'Launch',
  });
  const stream = await made(
    `initiatives/${initiative}/workstreams`,
    'workstream',
    { name: 'App' },
  );
  const checkpoints = `initiatives/${initiative}/workstreams/${stream}/checkpoints`;
  const development = await made(checkpoints, 'checkpoint', {
    title: 'Development',
  });
  const testing = await made(checkpoints, 'checkpoint', { title: 'Testing' });
  await made('dependencies', 'dependency', {
    fromCheckpointId: development,
    toCheckpointId: testing,
  });

  const initiativeUrl = `/orgs/${slug}/initiatives/${initiative}`;
  const testingUrl = `${initiativeUrl}/workstreams/${stream}/checkpoints/${testing}`;

  await test.step('an unfinished blocker is named, and its link finds it by id', async () => {
    await page.goto(testingUrl);
    await expect(summary).toContainText('Blocked');
    await expect(summary).toContainText(
      'There are no readiness checks to count.',
    );
    await reasons.getByRole('link', { name: 'Development' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(
      `${initiativeUrl}/workstreams/${stream}/checkpoints/${development}`,
    );
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Development',
    );
  });

  await test.step('two checks are added with the keyboard', async () => {
    await page.goto(testingUrl);

    for (const title of ['Login works', 'Payments work']) {
      await page.getByRole('link', { name: 'New readiness check' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'New readiness check',
      );
      await tabTo(page, page.getByLabel('Title'));
      await page.keyboard.type(title);
      await expectAccessible(page);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(testingUrl);
      await expect(page.getByRole('link', { name: title })).toBeVisible();
    }

    await expect(summary).toContainText(
      '0 of 2 checks passed, 0 failed, 2 pending.',
    );
  });

  await test.step('one passed and one pending reads as partially tested; a failed one blocks', async () => {
    await page.getByRole('link', { name: 'Login works' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveTitle('Login works · Testing · Relaygrid');
    await expectHeadingForScreenReaders(page, 'Edit check');
    await page.getByLabel('Tested version or commit').fill('build-12');
    await page
      .getByLabel('What was tested, and the stage of development')
      .fill('Payments not built yet');
    await press('Mark passed');
    await expect(said).toHaveText('The check is marked passed.');
    await expect(said).toBeFocused();
    const facts = page.locator('dd');
    const history = page.getByRole('list', { name: 'Review history' });
    await expect(
      facts.getByText('Passed on version build-12', { exact: true }),
    ).toBeVisible();
    await expect(facts.getByText('Payments not built yet')).toBeVisible();
    // The history signs the result with the account that recorded it.
    await expect(history.getByRole('listitem')).toHaveCount(1);
    await expect(history).toContainText('Passed on version build-12');
    await expect(history).toContainText('Payments not built yet');
    await expect(history).toContainText(`Reviewed by ${email}`);
    await expectAccessible(page);

    await page.getByLabel('Tested version or commit').fill('build-20');
    await press('Passed again');
    await expect(said).toHaveText('The new pass is recorded.');
    await press('Reset to pending');
    await expect(
      page.getByText('Pending. Last tested on version build-20'),
    ).toBeVisible();
    // No result without saying which version it was.
    await press('Mark passed');
    await expect(
      page.getByText('Enter the version or commit that was tested.'),
    ).toBeVisible();
    await page.getByLabel('Tested version or commit').fill('build-21');
    await press('Mark passed');
    await expect(
      facts.getByText('Passed on version build-21', { exact: true }),
    ).toBeVisible();
    await expect(history.getByRole('listitem')).toHaveCount(4);
    await expectNoSidewaysScroll(page);

    await page.goto(testingUrl);
    await expect(summary).toContainText(
      'Partially tested: 1 of 2 checks passed, 0 failed, 1 pending.',
    );
    await expectAccessible(page);

    await page.getByRole('link', { name: 'Payments work' }).focus();
    await page.keyboard.press('Enter');
    await page.getByLabel('Tested version or commit').fill('build-21');
    await press('Mark failed');
    await expect(said).toHaveText('The check is marked failed.');

    await page.goto(initiativeUrl);
    await expect(summary).toContainText('Blocked');
    await expect(reasons).toContainText('Failed check: Payments work');
    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await reasons.getByRole('link', { name: 'Payments work' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Payments work',
    );
  });

  await test.step('the check is renamed, reset, and deleted after a second press', async () => {
    await page.getByLabel('Title').fill('Payments go through');
    await press('Save changes');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Payments go through',
    );
    await press('Reset to pending');
    await expect(said).toHaveText('The check is pending again.');
    await press('Delete check');
    await expect(
      page.getByRole('button', { name: 'Confirm delete' }),
    ).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(testingUrl);
    await expect(summary).toContainText('1 of 1 check passed');
  });

  await test.step('an overdue open decision puts the initiative at risk until it is decided', async () => {
    await page.goto(initiativeUrl);
    await page.getByRole('link', { name: 'New decision' }).focus();
    await page.keyboard.press('Enter');
    await page.getByLabel('Title').fill('Which payment provider');
    await page.getByLabel('Due date').fill('2020-01-01');
    await expectAccessible(page);
    await press('Create decision');
    await expect(page).toHaveURL(initiativeUrl);
    await expect(reasons).toContainText(
      'Decision past its due date: Which payment provider',
    );

    await reasons.getByRole('link', { name: 'Which payment provider' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Which payment provider',
    );
    await expectHeadingForScreenReaders(page, 'Edit decision');
    await press('Mark decided');
    await expect(said).toHaveText('The decision is marked decided.');
    await expectAccessible(page);

    await page.goto(initiativeUrl);
    await expect(page.getByText('Decided, due 2020-01-01')).toBeVisible();
    await expect(page.getByText('Decision past its due date')).toHaveCount(0);
  });

  await test.step('the delivery map lists the work, and a filter is kept in the address', async () => {
    const mapUrl = `${initiativeUrl}/map`;
    const list = page.getByRole('list', { name: 'Checkpoints' });
    const titles = list.locator('.initiative-name');

    await page.goto(initiativeUrl);
    await page.getByRole('link', { name: 'Delivery map' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(mapUrl);
    await expect(page).toHaveTitle('Delivery map · Launch · Relaygrid');
    // The link that was followed is gone; focus is on the new page's heading.
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    // Blocked first, with what it waits for.
    await expect(titles).toHaveText(['Testing', 'Development']);
    await expect(list).toContainText('Depends on:');
    await expectAccessible(page);

    await page.getByLabel('Readiness').selectOption({ label: 'Blocked' });
    await press('Apply filters');
    await expect(page).toHaveURL(/\/map\?.*risk=blocked.*#results$/);
    await expect(titles).toHaveText(['Testing']);
    await expect(page.getByText('Showing 1 of 2.')).toBeVisible();
    await expect(page.getByLabel('Readiness')).toHaveValue('blocked');

    await page.getByRole('link', { name: 'Clear filters' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(mapUrl);
    await expect(titles).toHaveText(['Testing', 'Development']);
    await expect(page.getByLabel('Readiness')).toHaveValue('');

    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 720 });

    // The same checkpoints drawn, with the filter kept from view to view.
    const views = page.getByRole('navigation', { name: 'View' });
    const diagram = page.getByRole('region', { name: 'Dependency diagram' });
    const timeline = page.getByRole('region', { name: 'Timeline' });

    await views.getByRole('link', { name: 'Diagram' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${mapUrl}?view=diagram`);
    await expect(page).toHaveTitle(
      'Delivery map (diagram) · Launch · Relaygrid',
    );
    await expect(
      diagram.getByRole('link', {
        name: 'Testing, Blocked, waits for Development',
      }),
    ).toBeVisible();
    await expectAccessible(page);

    await page.getByLabel('Readiness').selectOption({ label: 'Blocked' });
    await press('Apply filters');
    await expect(page).toHaveURL(
      /\/map\?view=diagram&.*risk=blocked.*#results$/,
    );
    await expect(
      diagram.getByRole('link', { name: /^Development, .*not in this view$/ }),
    ).toBeVisible();

    await views.getByRole('link', { name: 'Timeline' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${mapUrl}?view=timeline&risk=blocked`);
    await expect(
      timeline.getByRole('link', { name: /^Testing, Blocked, / }),
    ).toBeVisible();
    await expect(timeline.getByRole('link')).toHaveCount(1);
    await expectAccessible(page);

    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(page);
    await page.setViewportSize({ width: 1280, height: 720 });

    // A mark is a link to the checkpoint itself.
    await page.goto(`${mapUrl}?view=diagram`);
    await diagram.getByRole('link', { name: /^Development, / }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Development',
    );

    await page.goto(mapUrl);
    await list.getByRole('link', { name: 'Development' }).first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Development',
    );
  });

  await test.step('the queue lists the member’s own open work and why', async () => {
    const me = (await (await page.request.get('/v1/me')).json()).user.id;
    const changed = await page.request.patch(
      `/v1/orgs/${slug}/checkpoints/${testing}`,
      { data: { assigneeUserIds: [me] } },
    );
    expect(changed.status()).toBe(200);
    const waiting = page.getByRole('region', { name: 'Waiting' });

    await page.goto(`/orgs/${slug}`);
    await page.getByRole('link', { name: 'Your next actions' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/orgs/${slug}/next-actions`);
    await expect(page).toHaveTitle(
      `Your next actions · Ready ${run} · Relaygrid`,
    );
    await expect(waiting).toContainText('Checkpoint · assigned to you');
    await expect(waiting.getByRole('list', { name: 'Reasons' })).toContainText(
      'Waits for an unfinished checkpoint: Development',
    );
    await expectAccessible(page);

    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoSidewaysScroll(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waiting.getByRole('link', { name: 'Testing' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Testing');
  });

  await test.step('the inbox is empty with one member, and keeps their choices', async () => {
    await page.goto(`/orgs/${slug}`);
    await page.getByRole('link', { name: 'Notifications' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/orgs/${slug}/notifications`);
    await expect(page.getByText('You have no notifications.')).toBeVisible();
    await expectAccessible(page);

    const owned = page.getByRole('checkbox', {
      name: 'Changes to readiness checks and decisions I own',
    });
    await owned.focus();
    await page.keyboard.press('Space');
    const email = page.getByRole('checkbox', { name: 'Also email me these' });
    await expect(email).not.toBeChecked();
    await email.focus();
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: 'Save choices' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').last()).toHaveText('Choices saved.');
    await page.reload();
    await expect(owned).not.toBeChecked();
    await expect(email).toBeChecked();

    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoSidewaysScroll(page);
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step('an open page shows a change made elsewhere, without a reload', async () => {
    await page.goto(`/orgs/${slug}/initiatives`);
    // Said once the page is listening.
    await page.waitForResponse((response) =>
      response.url().endsWith(`/v1/orgs/${slug}/changes`),
    );
    const created = await page.request.post(`/v1/orgs/${slug}/initiatives`, {
      data: { name: 'Seen live' },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(created.status()).toBe(201);
    await expect(page.getByRole('link', { name: 'Seen live' })).toBeVisible({
      timeout: 15_000,
    });
  });

  await test.step('a file goes from the browser to storage, comes back as a download, and is deleted', async () => {
    await page.goto(testingUrl);
    const files = page.getByRole('region', { name: 'Files' });
    // Set for this test wherever the API has a scanner, as in CI.
    const scanning = Boolean(process.env.CLAMAV_ADDRESS);
    await expect(
      files.getByText(
        scanning
          ? 'Files are checked for viruses before they are added.'
          : 'Files are not scanned for viruses.',
      ),
    ).toBeVisible();

    /** The worker scans, and the open page reads the list again by itself. */
    const afterScan = { timeout: 30_000 };

    if (scanning) {
      // The EICAR test string, split so no scanner takes this file for it.
      const eicar = [
        'X5O!P%@AP[4\\PZX54(P^)7CC)7}$',
        'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
      ].join('');
      await files.getByLabel('Add a file').setInputFiles({
        name: 'threat.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(eicar),
      });
      await press('Upload');
      await expect(
        files.getByText('Refused: the virus check found a threat.', {
          exact: false,
        }),
      ).toBeVisible(afterScan);
      await expect(
        files.getByRole('button', { name: 'Download threat.txt' }),
      ).toHaveCount(0);
      await expectAccessible(page);
      await press('Remove threat.txt');
      await expect(files.getByText('There are no files yet.')).toBeVisible();
    }

    await files.getByLabel('Add a file').setInputFiles({
      name: 'results.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('all passed'),
    });
    await press('Upload');
    await expect(
      files.getByRole('button', { name: 'Download results.txt' }),
    ).toBeVisible(afterScan);
    await expect(files.getByText('10 B · ')).toBeVisible();

    const downloading = page.waitForEvent('download');
    await press('Download results.txt');
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('results.txt');
    expect((await readFile(await download.path())).toString()).toBe(
      'all passed',
    );

    await press('Delete results.txt');
    await press('Confirm delete');
    await expect(files.getByText('There are no files yet.')).toBeVisible();
  });

  await test.step('a check under the wrong checkpoint is not found, and a signed-out visitor is sent to sign-in', async () => {
    const response = await page.goto(
      `${testingUrl}/checks/00000000-0000-4000-8000-000000000000`,
    );
    expect(response?.status()).toBe(404);

    await page.goto(`/orgs/${slug}`);
    await signOut(page);
    await page.goto(`/orgs/${slug}/checkpoints/${testing}`);
    await expect(page).toHaveURL('/sign-in');
  });
});
