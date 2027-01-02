import { expect, test, type Browser, type Page } from '@playwright/test';

import { mailTo } from './mailpit';
import {
  createOrganization,
  expectAccessible,
  expectNoSidewaysScroll,
  openSignInLink,
  requestSignInLink,
  tabTo,
} from './steps';

// Names nobody else uses, so the test needs no cleanup and can run again.
const run = Date.now().toString(36);

/** A person in a browser of their own, signed in through the emailed link. */
async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await requestSignInLink(page, email);
  await openSignInLink(page, email);

  return page;
}

async function press(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).focus();
  await page.keyboard.press('Enter');
}

async function follow(page: Page, name: string) {
  // The queue links a checkpoint from its own entry and from a check's.
  await page.getByRole('link', { name, exact: true }).first().focus();
  await page.keyboard.press('Enter');
}

/** The link of an invitation email. */
const acceptLinkIn = (mail: string) =>
  /https?:\/\/\S+\/invitations\/accept\?token=[\w-]+/.exec(mail)![0];

/** The page at 320 pixels wide, the narrowest it must work at. */
async function expectReflows(page: Page) {
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoSidewaysScroll(page);
  await page.setViewportSize({ width: 1280, height: 720 });
}

/** Tab to a control and press Enter, as someone without a mouse does. */
async function reach(page: Page, role: 'button' | 'link', name: string) {
  await tabTo(page, page.getByRole(role, { name, exact: true }), 20);
  await page.keyboard.press('Enter');
}

/** Nothing the server sends for this page names any of `others`. */
async function expectNotSent(page: Page, others: readonly string[]) {
  const sent = await (await page.reload())!.text();

  for (const other of others) {
    expect(sent).not.toContain(other);
  }
}

test('a team: a contributor and a viewer see and do only what their role allows, and hear what concerns them', async ({
  browser,
}) => {
  const slug = `team-${run}`;
  const ownerEmail = `team-owner-${run}@example.com`;
  const contributorEmail = `team-contributor-${run}@example.com`;
  const viewerEmail = `team-viewer-${run}@example.com`;
  const api = `/v1/orgs/${slug}`;

  const owner = await signedIn(browser, ownerEmail);
  await createOrganization(owner, `Team ${run}`, slug);
  await expect(owner).toHaveURL(`/orgs/${slug}`);
  const contributor = await (await browser.newContext()).newPage();
  const viewer = await (await browser.newContext()).newPage();
  let contributorLink = '';

  // One long word, to see that the page wraps it.
  const withdrawnEmail = `team-withdrawn-${'x'.repeat(36)}-${run}@example.com`;

  await test.step('the owner invites a contributor and a viewer, and withdraws a third invitation, with the keyboard', async () => {
    await follow(owner, 'Members');
    await expect(owner.getByRole('heading', { level: 1 })).toHaveText(
      'Members',
    );
    const waiting = owner.getByRole('list', { name: 'Waiting invitations' });
    const email = owner.getByLabel('Email');
    const role = owner.getByLabel('Role');
    const said = owner.getByRole('status').first();
    await tabTo(owner, email);

    for (const [address, name] of [
      [contributorEmail, 'contributor'],
      [viewerEmail, 'viewer'],
      [withdrawnEmail, 'viewer'],
    ] as const) {
      await owner.keyboard.type(address);
      await owner.keyboard.press('Tab');
      await expect(role).toBeFocused();
      await owner.keyboard.type(name);
      await expect(role).toHaveValue(name);
      await owner.keyboard.press('Tab');
      await owner.keyboard.press('Enter');
      await expect(said).toHaveText(`Invitation sent to ${address}.`);
      await expect(said).toBeFocused();
      await expect(waiting).toContainText(address);

      // Back past the button and the role to the empty field.
      for (let presses = 0; presses < 3; presses++) {
        await owner.keyboard.press('Shift+Tab');
      }

      await expect(email).toBeFocused();
    }

    await expectAccessible(owner);
    await expectReflows(owner);

    const mail = await mailTo(withdrawnEmail, 'Your Relaygrid invitation');
    await tabTo(
      owner,
      owner.getByRole('button', {
        name: `Withdraw the invitation to ${withdrawnEmail}`,
      }),
    );
    await owner.keyboard.press('Enter');
    const withdrawn = owner.getByText(
      `The invitation to ${withdrawnEmail} no longer works.`,
    );
    await expect(withdrawn).toBeFocused();
    await expect(waiting).not.toContainText(withdrawnEmail);

    await owner.goto(acceptLinkIn(mail));
    await expect(owner.getByRole('heading', { level: 1 })).toHaveText(
      'This invitation is no longer valid',
    );
    await expectAccessible(owner);
    await owner.goto(`/orgs/${slug}`);
  });

  await test.step('each opens the email, signs in with that address, and accepts', async () => {
    for (const [page, email, role] of [
      [contributor, contributorEmail, 'contributor'],
      [viewer, viewerEmail, 'viewer'],
    ] as const) {
      const mail = await mailTo(email, 'Your Relaygrid invitation');
      expect(mail).toContain(
        `"Team ${run}" on Relaygrid with the role ${role}`,
      );
      expect(mail).not.toContain(ownerEmail);
      const link = acceptLinkIn(mail);

      await page.goto(link);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'You have an invitation',
      );
      await expectAccessible(page);
      await tabTo(page, page.getByLabel('Email'));
      await page.keyboard.type(email);
      await page.keyboard.press('Enter');
      await expect(page.getByRole('status')).toBeFocused();
      await openSignInLink(page, email);

      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        `Join Team ${run}`,
      );
      await expect(page.getByText(`with the role ${role}`)).toBeVisible();

      if (role === 'contributor') {
        contributorLink = link;
        // Someone else who has the link learns nothing from it.
        await owner.goto(link);
        await expect(owner.getByRole('heading', { level: 1 })).toHaveText(
          'This invitation is for another address',
        );
        await expect(owner.getByText(email)).toHaveCount(0);
        await expectAccessible(owner);
        await owner.goto(`/orgs/${slug}`);
      }

      await expectAccessible(page);
      await expectReflows(page);
      await press(page, 'Accept invitation');
      await expect(page).toHaveURL(`/orgs/${slug}`);
    }

    // The link worked once.
    await contributor.goto(contributorLink);
    await expect(contributor.getByRole('heading', { level: 1 })).toHaveText(
      'This invitation is no longer valid',
    );
  });

  const userId = async (page: Page) =>
    (
      (await (await page.request.get('/v1/me')).json()) as {
        user: { id: string };
      }
    ).user.id;
  const ownerId = await userId(owner);
  const contributorId = await userId(contributor);

  // The owner's work, made through the API: its screens have journeys of their own.
  const made = async (path: string, key: string, data: object) => {
    const response = await owner.request.post(`${api}/${path}`, { data });
    expect(response.status(), await response.text()).toBe(201);

    return ((await response.json()) as Record<string, { id: string }>)[key]!.id;
  };
  const initiative = await made('initiatives', 'initiative', {
    name: 'Opening night',
  });
  const stream = await made(
    `initiatives/${initiative}/workstreams`,
    'workstream',
    { name: 'Stage' },
  );
  const checkpoints = `initiatives/${initiative}/workstreams/${stream}/checkpoints`;
  const rigging = await made(checkpoints, 'checkpoint', {
    title: 'Rigging',
    assigneeUserIds: [ownerId],
  });
  const sound = await made(checkpoints, 'checkpoint', {
    title: 'Sound check',
    assigneeUserIds: [contributorId],
  });
  await made('dependencies', 'dependency', {
    fromCheckpointId: rigging,
    toCheckpointId: sound,
  });
  const microphones = await made(
    `checkpoints/${sound}/readiness-checks`,
    'readinessCheck',
    { title: 'Microphones work', ownerUserId: contributorId },
  );
  const licence = await made(
    `checkpoints/${sound}/readiness-checks`,
    'readinessCheck',
    { title: 'Licence signed', ownerUserId: ownerId },
  );

  const base = `/orgs/${slug}/initiatives/${initiative}/workstreams/${stream}/checkpoints`;
  const soundUrl = `${base}/${sound}`;
  const riggingUrl = `${base}/${rigging}`;
  const ownerDetails = [ownerEmail];

  await test.step('a contributor lands in the organization and sees their own next actions, and nobody else’s', async () => {
    await contributor.goto('/orgs');
    await expect(contributor).toHaveURL(`/orgs/${slug}`);
    await follow(contributor, 'Your next actions');

    const waiting = contributor.getByRole('region', { name: 'Waiting' });
    await expect(waiting).toContainText('Checkpoint · assigned to you');
    await expect(waiting).toContainText(
      'Waits for an unfinished checkpoint: Rigging',
    );
    await expect(
      contributor.getByRole('link', { name: 'Microphones work' }),
    ).toBeVisible();
    await expect(
      contributor.getByRole('link', { name: 'Licence signed' }),
    ).toHaveCount(0);
    await expectNotSent(contributor, ownerDetails);
  });

  await test.step('the members page is not theirs', async () => {
    await contributor.goto(`/orgs/${slug}`);
    await expect(
      contributor.getByRole('link', { name: 'Members', exact: true }),
    ).toHaveCount(0);
    const response = await contributor.goto(`/orgs/${slug}/members`);
    expect(response?.status()).toBe(404);
    await expect(contributor.getByText(ownerEmail)).toHaveCount(0);
    // Nor is the activity, which names who did what.
    const activity = await contributor.goto(`/orgs/${slug}/activity`);
    expect(activity?.status()).toBe(404);
    await contributor.goto(`/orgs/${slug}`);
    await follow(contributor, 'Your next actions');
  });

  await test.step('their checkpoint has no owner’s controls, and names no other member', async () => {
    await follow(contributor, 'Sound check');
    await expect(contributor.getByRole('heading', { level: 1 })).toHaveText(
      'Sound check',
    );
    await expect(contributor.getByText('Owned by you')).toBeVisible();

    for (const name of ['Start', 'Complete', 'Save changes']) {
      await expect(
        contributor.getByRole('button', { name, exact: true }),
      ).toHaveCount(0);
    }

    await expect(
      contributor.getByRole('link', { name: 'New readiness check' }),
    ).toHaveCount(0);
    await expectNotSent(contributor, ownerDetails);
    await expectAccessible(contributor);

    // Nor does the API tell them who else is on the work.
    const blocker = await contributor.request.get(
      `${api}/checkpoints/${rigging}`,
    );
    expect(blocker.status()).toBe(200);
    expect(await blocker.text()).not.toContain(ownerId);
    expect((await contributor.request.get(`${api}/members`)).status()).toBe(
      403,
    );
  });

  await test.step('they add a file where they are assigned, and nowhere else', async () => {
    const files = contributor.getByRole('region', { name: 'Files' });
    await files.getByLabel('Add a file').setInputFiles({
      name: 'levels.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('all clear'),
    });
    await press(contributor, 'Upload');
    await expect(
      files.getByRole('button', { name: 'Download levels.txt' }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      files.getByRole('button', { name: 'Delete levels.txt' }),
    ).toHaveCount(0);

    await contributor.goto(riggingUrl);
    await expect(contributor.getByRole('heading', { level: 1 })).toHaveText(
      'Rigging',
    );
    await expect(contributor.getByLabel('Add a file')).toHaveCount(0);
    const refused = await contributor.request.post(
      `${api}/checkpoints/${rigging}/attachments`,
      {
        data: {
          fileName: 'levels.txt',
          contentType: 'text/plain',
          sizeBytes: 9,
        },
      },
    );
    expect(refused.status()).toBe(403);
  });

  await test.step('they record a result on the check they own, and on no other', async () => {
    await contributor.goto(`${soundUrl}/checks/${microphones}`);
    await contributor.getByLabel('Tested version or commit').fill('build-7');
    await press(contributor, 'Mark passed');
    await expect(contributor.getByRole('status').first()).toHaveText(
      'The check is marked passed.',
    );
    await expect(
      contributor.getByRole('list', { name: 'Review history' }),
    ).toContainText('Reviewed by you');
    await expect(contributor.getByLabel('Title')).toHaveCount(0);

    await contributor.goto(`${soundUrl}/checks/${licence}`);
    await expect(contributor.getByRole('heading', { level: 1 })).toHaveText(
      'Licence signed',
    );
    await expect(
      contributor.getByRole('button', { name: 'Mark passed' }),
    ).toHaveCount(0);
    const refused = await contributor.request.post(
      `${api}/readiness-checks/${licence}/pass`,
      { data: { testedVersion: 'build-7' } },
    );
    expect(refused.status()).toBe(403);
    // Nor may they delete the one they own.
    const removed = await contributor.request.delete(
      `${api}/readiness-checks/${microphones}`,
    );
    expect(removed.status()).toBe(403);
  });

  await test.step('they turn on email, and wait on the notifications page', async () => {
    await contributor.goto(`/orgs/${slug}/notifications`);
    const email = contributor.getByRole('checkbox', {
      name: 'Also email me these',
    });
    await email.focus();
    await contributor.keyboard.press('Space');
    await press(contributor, 'Save choices');
    await expect(contributor.getByRole('status').last()).toHaveText(
      'Choices saved.',
    );
  });

  await test.step('the owner sees who reviewed, and finishes what the contributor waits on', async () => {
    await owner.goto(`${soundUrl}/checks/${microphones}`);
    await expect(
      owner.getByRole('list', { name: 'Review history' }),
    ).toContainText(`Reviewed by ${contributorEmail}`);

    // The contributor records another result while the owner has it open.
    const again = await contributor.request.post(
      `${api}/readiness-checks/${microphones}/pass`,
      { data: { testedVersion: 'build-8' } },
    );
    expect(again.status()).toBe(200);
    await press(owner, 'Delete check');
    await expect(
      owner.getByRole('button', { name: 'Confirm delete' }),
    ).toBeFocused();
    await owner.keyboard.press('Enter');
    const warning = owner
      .getByRole('alert')
      .filter({ hasText: 'Someone else changed this check' });
    await expect(warning).toBeFocused();
    await expect(warning).toContainText('it was not deleted');
    await expectAccessible(owner);
    await expectReflows(owner);
    await owner.keyboard.press('Tab');
    await expect(
      owner.getByRole('button', { name: 'Delete anyway' }),
    ).toBeFocused();
    await owner.keyboard.press('Tab');
    await expect(
      owner.getByRole('button', { name: 'Keep the check' }),
    ).toBeFocused();
    await owner.keyboard.press('Enter');
    await expect(
      owner.getByRole('button', { name: 'Delete check' }),
    ).toBeFocused();

    await owner.goto(riggingUrl);
    await press(owner, 'Complete');
    await expect(owner.getByRole('status').first()).toHaveText(
      'The checkpoint is completed.',
    );
  });

  const headline = 'Something your checkpoint was waiting on is finished';

  await test.step('the contributor is told, on the open page and by email', async () => {
    // The page reads the list again by itself.
    await expect(contributor.getByText(headline)).toBeVisible({
      timeout: 20_000,
    });
    await expectAccessible(contributor);

    const mail = await mailTo(contributorEmail, `Relaygrid: ${headline}`);
    expect(mail).toContain(`/orgs/${slug}/notifications`);
    expect(mail).not.toContain(ownerEmail);

    await press(contributor, 'Mark all as read');
    await expect(contributor.getByText('Nothing unread.')).toBeVisible();

    await follow(contributor, 'Team ' + run);
    await follow(contributor, 'Your next actions');
    await expect(
      contributor.getByRole('region', { name: 'Ready' }),
    ).toContainText('Sound check');
  });

  await test.step('the contributor is told of work taken from them, and can still open it', async () => {
    const lighting = await made(checkpoints, 'checkpoint', {
      title: 'Lighting',
      assigneeUserIds: [contributorId],
    });
    const lamps = await made(
      `checkpoints/${lighting}/readiness-checks`,
      'readinessCheck',
      { title: 'Lamps tested', ownerUserId: contributorId },
    );
    const cabling = await made(checkpoints, 'checkpoint', {
      title: 'Cabling',
    });
    const waits = await made('dependencies', 'dependency', {
      fromCheckpointId: cabling,
      toCheckpointId: sound,
    });
    const done = async (response: ReturnType<typeof owner.request.post>) =>
      expect((await response).ok()).toBe(true);

    await done(owner.request.post(`${api}/checkpoints/${cabling}/cancel`));
    await done(
      owner.request.patch(`${api}/readiness-checks/${lamps}`, {
        data: { ownerUserId: ownerId },
      }),
    );

    await contributor.goto(`/orgs/${slug}/notifications`);
    const list = contributor.getByRole('main').getByRole('listitem');
    const cancelled = list.filter({
      hasText: 'Something your checkpoint was waiting on was cancelled',
    });
    const lost = list.filter({
      hasText: 'You no longer own a readiness check',
    });
    // The page reads the list again by itself.
    await expect(cancelled).toContainText('Sound check', { timeout: 20_000 });
    await expect(lost).toContainText('Lamps tested', { timeout: 20_000 });

    // Taken off only now: a check's page is under its checkpoint.
    await done(
      owner.request.patch(`${api}/checkpoints/${lighting}`, {
        data: { assigneeUserIds: [] },
      }),
    );
    const off = list.filter({ hasText: 'You were taken off a checkpoint' });
    await expect(off).toContainText('Lighting', { timeout: 20_000 });
    await expectAccessible(contributor);
    await expectReflows(contributor);
    await expectNotSent(contributor, ownerDetails);

    await off.getByRole('link', { name: 'Lighting' }).focus();
    await contributor.keyboard.press('Enter');
    await expect(contributor.getByRole('heading', { level: 1 })).toHaveText(
      'Lighting',
    );
    await expect(contributor.getByText('Owned by you')).toHaveCount(0);

    await contributor.goto(`/orgs/${slug}/notifications`);
    await lost.getByRole('link', { name: 'Lamps tested' }).focus();
    await contributor.keyboard.press('Enter');
    await expect(contributor.getByRole('heading', { level: 1 })).toHaveText(
      'Lamps tested',
    );
    await expect(
      contributor.getByRole('button', { name: 'Mark passed' }),
    ).toHaveCount(0);

    // Leave the work below as it was.
    await done(owner.request.delete(`${api}/dependencies/${waits}`));
  });

  await test.step('a viewer reads the same work and can change none of it', async () => {
    await viewer.goto('/orgs');
    await expect(viewer).toHaveURL(`/orgs/${slug}`);
    await follow(viewer, 'Your next actions');
    await expect(
      viewer.getByText(
        'Nothing is assigned to you or owned by you that is still open.',
      ),
    ).toBeVisible();

    await viewer.goto(soundUrl);
    await expect(viewer.getByRole('heading', { level: 1 })).toHaveText(
      'Sound check',
    );
    await expect(
      viewer.getByRole('button', { name: 'Download levels.txt' }),
    ).toBeVisible();
    await expect(viewer.getByLabel('Add a file')).toHaveCount(0);
    await expect(
      viewer.getByRole('button', { name: 'Complete', exact: true }),
    ).toHaveCount(0);
    await expect(viewer.getByText('Owned by you')).toHaveCount(0);
    await expectNotSent(viewer, [ownerEmail, contributorEmail]);
    await expectAccessible(viewer);

    await viewer.goto(`${soundUrl}/checks/${microphones}`);
    await expect(
      viewer.getByRole('list', { name: 'Review history' }),
    ).toContainText('Reviewed by another member');
    await expect(
      viewer.getByRole('button', { name: 'Passed again' }),
    ).toHaveCount(0);
    await expectNotSent(viewer, [ownerEmail, contributorEmail]);

    const read = await viewer.request.get(`${api}/checkpoints/${sound}`);
    expect(read.status()).toBe(200);
    expect(await read.text()).not.toContain(contributorId);

    for (const [path, data] of [
      [`checkpoints/${sound}/start`, {}],
      [`readiness-checks/${microphones}/fail`, { testedVersion: 'build-7' }],
    ] as const) {
      const refused = await viewer.request.post(`${api}/${path}`, { data });
      expect(refused.status(), path).toBe(403);
    }
  });

  await test.step('the only owner cannot leave', async () => {
    await owner.goto(`/orgs/${slug}/members/${ownerId}`);
    await reach(owner, 'button', 'Leave organization');
    await expect(
      owner.getByRole('button', { name: 'Confirm leaving' }),
    ).toBeFocused();
    await owner.keyboard.press('Enter');
    const refusal = owner.getByText(
      'An organization needs at least one owner.',
      { exact: false },
    );
    await expect(refusal).toBeFocused();
    await expectAccessible(owner);
  });

  const files = contributor.getByRole('region', { name: 'Files' });

  await test.step('the owner makes the contributor a viewer, whose open page follows', async () => {
    // Said once the page is listening.
    const listening = contributor.waitForResponse((response) =>
      response.url().endsWith(`${api}/changes`),
    );
    await contributor.goto(soundUrl);
    await listening;
    await expect(files.getByLabel('Add a file')).toBeVisible();

    await owner.goto(`/orgs/${slug}`);
    await reach(owner, 'link', 'Members');
    await reach(owner, 'link', contributorEmail);
    await expect(owner.getByRole('heading', { level: 1 })).toHaveText(
      contributorEmail,
    );
    const role = owner.getByLabel('New role');
    await tabTo(owner, role, 20);
    await owner.keyboard.type('viewer');
    await expect(role).toHaveValue('viewer');
    await expect(
      owner.getByText('cannot record results or add files', { exact: false }),
    ).toBeVisible();
    await expectAccessible(owner);
    await expectReflows(owner);
    await owner.keyboard.press('Tab');
    await owner.keyboard.press('Enter');
    const said = owner.getByRole('status').first();
    await expect(said).toHaveText('Their role is now viewer.');
    await expect(said).toBeFocused();

    await expect(files.getByLabel('Add a file')).toHaveCount(0, {
      timeout: 15_000,
    });
  });

  await test.step('the owner removes them: the open page clears, their open work is unassigned, and history keeps their name', async () => {
    await expect(
      owner.getByText(
        'Removing them takes them off their unfinished work: 1 checkpoint. Finished work keeps their name.',
        { exact: false },
      ),
    ).toBeVisible();
    await reach(owner, 'button', 'Remove from organization');
    await expect(
      owner.getByRole('button', { name: 'Confirm removal' }),
    ).toBeFocused();
    await owner.keyboard.press('Enter');
    await expect(owner).toHaveURL(`/orgs/${slug}/members`);
    await expect(
      owner.getByRole('list', { name: 'Members' }),
    ).not.toContainText(contributorEmail);

    // Without a reload or a click.
    await expect(contributor.getByRole('heading', { level: 1 })).toHaveText(
      'Page not found',
      { timeout: 15_000 },
    );
    await expect(contributor.getByText('Sound check')).toHaveCount(0);

    const checkpoint = await owner.request.get(`${api}/checkpoints/${sound}`);
    expect(
      (
        (await checkpoint.json()) as {
          checkpoint: { assigneeUserIds: string[] };
        }
      ).checkpoint.assigneeUserIds,
    ).toEqual([]);

    const former = `${contributorEmail} (former member)`;

    // The feed says what happened, and who did it, in words.
    await owner.goto(`/orgs/${slug}`);
    await reach(owner, 'link', 'Activity');
    await expect(owner.getByRole('heading', { level: 1 })).toHaveText(
      'Activity',
    );
    const feed = owner.getByRole('list', { name: 'Activity, newest first' });
    // Not by position: the work taken off them is recorded at the same instant.
    await expect(feed).toContainText(`removed ${contributorEmail}.`);
    await expect(feed).toContainText('joined as a contributor.');
    await expectAccessible(owner);
    await expectReflows(owner);

    await owner.goto(`${soundUrl}/checks/${microphones}`);
    await expect(owner.getByText(`Owner: ${former}`)).toBeVisible();
    await expect(
      owner.getByRole('list', { name: 'Review history' }),
    ).toContainText(`Reviewed by ${former}`);
    await expect(
      owner.getByLabel('Owner').locator('option:checked'),
    ).toHaveText(former);
    await expectAccessible(owner);
    await expectReflows(owner);
    await owner.goto(soundUrl);
    await expect(owner.getByRole('region', { name: 'Files' })).toContainText(
      `added by ${former}`,
    );
  });

  await test.step('a viewer sees no name of theirs, before or after they left', async () => {
    await viewer.goto(`${soundUrl}/checks/${microphones}`);
    await expect(
      viewer.getByRole('list', { name: 'Review history' }),
    ).toContainText('Reviewed by another member');
    await expect(viewer.getByText('former member')).toHaveCount(0);
    await expectNotSent(viewer, [contributorEmail, 'former member']);
    await viewer.goto(soundUrl);
    await expectNotSent(viewer, [contributorEmail, 'former member']);
    expect((await viewer.request.get(`${api}/former-members`)).status()).toBe(
      403,
    );
  });

  await test.step('a viewer leaves, with the keyboard, and has no access after', async () => {
    await viewer.goto(`/orgs/${slug}`);
    await reach(viewer, 'link', 'Your membership');
    await expect(viewer.getByRole('heading', { level: 1 })).toHaveText(
      'Your membership',
    );
    await expect(
      viewer.getByText('You have no unfinished work.', { exact: false }),
    ).toBeVisible();
    await expectAccessible(viewer);
    await expectReflows(viewer);

    await reach(viewer, 'button', 'Leave organization');
    await expect(
      viewer.getByRole('button', { name: 'Confirm leaving' }),
    ).toBeFocused();
    await viewer.keyboard.press('Enter');
    await expect(viewer).toHaveURL('/orgs');
    await expect(
      viewer.getByRole('heading', { name: 'Create an organization' }),
    ).toBeVisible();
    expect((await viewer.goto(soundUrl))!.status()).toBe(404);
  });
});
