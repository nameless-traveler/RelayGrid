// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { EditInitiativeForm } from './app/orgs/[orgSlug]/initiatives/[initiativeId]/edit-initiative-form';
import { CheckpointForm } from './app/orgs/[orgSlug]/initiatives/[initiativeId]/workstreams/[workstreamId]/checkpoints/checkpoint-form';
import { WorkstreamForm } from './app/orgs/[orgSlug]/initiatives/[initiativeId]/workstreams/workstream-form';
import { checkCommands } from './readiness-shared';
import { RecordActions } from './record-actions';
import { RecordForm } from './record-editor';

const ada = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const eve = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';
const gone = 'f0f0f0f0-0000-4000-8000-000000000000';
const members = [
  { userId: ada, label: 'Ada' },
  { userId: eve, label: 'Eve' },
];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const clash = (...paths: string[]) =>
  json(409, {
    error: {
      code: 'changed_elsewhere',
      message: 'x',
      correlationId: 'c',
      fields: paths.map((path) => ({ path, code: 'changed_elsewhere' })),
    },
  });

function replies(...list: Response[]) {
  const fetchMock = vi.fn<typeof fetch>();

  for (const response of list) fetchMock.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
}

const bodyOf = (fetchMock: ReturnType<typeof replies>, call: number) =>
  JSON.parse(String(fetchMock.mock.calls[call]![1]!.body)) as unknown;
const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));
const field = (label: string) =>
  screen.getByLabelText(label) as HTMLInputElement;
const retype = async (label: string, text: string) => {
  await userEvent.clear(field(label));
  await userEvent.type(field(label), text);
};
const warning = () => screen.getByRole('alert');
const status = () => screen.getByRole('status').textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockReset();
  router.refresh.mockReset();
});

const initiative = {
  name: 'Dock',
  status: 'planned',
  startDate: '',
  dueDate: '',
  ownerUserId: '',
};
const theirInitiative = {
  name: 'Theirs',
  status: 'on_hold',
  startDate: null,
  dueDate: '2027-03-01',
  ownerUserId: eve,
};
const editInitiative = () =>
  render(
    <EditInitiativeForm
      slug="acme"
      initiativeId="i1"
      initial={initiative}
      members={members}
    />,
  );

describe('a save that clashes with someone else’s', () => {
  it('says so, shows theirs, asks nothing of the form, and takes focus', async () => {
    const fetchMock = replies(
      clash('name', 'status', 'dueDate', 'ownerUserId'),
      json(200, { initiative: theirInitiative }),
    );
    editInitiative();
    await retype('Name', 'Mine');
    await press('Save changes');

    expect(warning().textContent).toContain(
      'Someone else changed this while you were editing, so nothing was saved.',
    );
    expect(
      [...warning().querySelectorAll('li')].map((li) => li.textContent),
    ).toEqual([
      'Name is now “Theirs”.',
      'Status is now On hold.',
      'Due date is now 2027-03-01.',
      'Owner is now Eve.',
    ]);
    expect(warning().textContent).toContain(
      'If you did not expect that, check with another owner or operator before you choose.',
    );
    expect(document.activeElement).toBe(warning());
    expect(field('Name').value).toBe('Mine');
    expect(fetchMock.mock.calls[1]![0]).toBe('/v1/orgs/acme/initiatives/i1');
    expect(router.refresh).toHaveBeenCalled();
    expect(status()).toBe('');
  });

  it('saves mine over theirs on “Save mine”, from what theirs is', async () => {
    const fetchMock = replies(
      clash('name'),
      json(200, { initiative: theirInitiative }),
      json(200, { initiative: { ...theirInitiative, name: 'Mine' } }),
    );
    editInitiative();
    await retype('Name', 'Mine');
    await press('Save changes');
    await press('Save mine');

    expect(bodyOf(fetchMock, 2)).toEqual({
      name: 'Mine',
      expected: { name: 'Theirs' },
    });
    expect(status()).toBe('Saved.');
    expect(screen.queryByRole('alert')).toBeNull();
    // What is stored is shown, their other changes included.
    expect(field('Status').value).toBe('on_hold');
  });

  it('warns again when they change it once more before “Save mine”', async () => {
    replies(
      clash('name'),
      json(200, { initiative: theirInitiative }),
      clash('name'),
      json(200, { initiative: { ...theirInitiative, name: 'Theirs again' } }),
    );
    editInitiative();
    await retype('Name', 'Mine');
    await press('Save changes');
    await press('Save mine');

    expect(warning().textContent).toContain('Name is now “Theirs again”.');
    expect(document.activeElement).toBe(warning());
  });

  it('puts theirs in the form on “Use theirs”, keeps my other changes, and saves nothing yet', async () => {
    const fetchMock = replies(
      clash('name'),
      json(200, { initiative: theirInitiative }),
      json(200, { initiative: theirInitiative }),
    );
    editInitiative();
    await retype('Name', 'Mine');
    await userEvent.selectOptions(field('Status'), 'active');
    await press('Save changes');
    await press('Use theirs');

    expect(field('Name').value).toBe('Theirs');
    expect(field('Status').value).toBe('active');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(status()).toBe(
      'Their values are in the form. Nothing is saved until you press Save changes.',
    );
    expect(document.activeElement).toBe(screen.getByRole('status'));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await press('Save changes');
    expect(bodyOf(fetchMock, 2)).toEqual({
      status: 'active',
      expected: { status: 'planned' },
    });
  });

  const workstreamForm = (name: string) => (
    <WorkstreamForm
      slug="acme"
      initiativeId="i1"
      workstream={{ id: 'w1', initial: { name, ownerUserId: '' } }}
      members={members}
    />
  );
  const theirName = (name: string) =>
    json(200, { workstream: { name, ownerUserId: null } });

  it('takes on “Use theirs” what the page has read since the warning', async () => {
    replies(clash('name'), theirName('Second'));
    const view = render(workstreamForm('Original'));
    await retype('Name', 'Mine');
    await press('Save changes');

    view.rerender(workstreamForm('Second'));
    view.rerender(workstreamForm('Third'));
    await press('Use theirs');

    expect(field('Name').value).toBe('Third');
  });

  it('forgets what was read before a newer warning', async () => {
    replies(
      clash('name'),
      theirName('Second'),
      clash('name'),
      theirName('Fourth'),
    );
    const view = render(workstreamForm('Original'));
    await retype('Name', 'Mine');
    await press('Save changes');
    view.rerender(workstreamForm('Third'));
    await press('Save mine');
    await press('Use theirs');

    expect(field('Name').value).toBe('Fourth');
  });

  it('says the save failed when theirs cannot be read', async () => {
    replies(clash('name'), json(500, {}));
    editInitiative();
    await retype('Name', 'Mine');
    await press('Save changes');

    expect(warning().textContent).toContain('Check your connection');
    expect(screen.queryByRole('button', { name: 'Save mine' })).toBeNull();
  });

  it('works the same for a workstream', async () => {
    const fetchMock = replies(
      clash('name', 'ownerUserId'),
      json(200, { workstream: { name: 'Theirs', ownerUserId: null } }),
      json(200, { workstream: { name: 'Mine', ownerUserId: null } }),
    );
    render(
      <WorkstreamForm
        slug="acme"
        initiativeId="i1"
        workstream={{ id: 'w1', initial: { name: 'Sound', ownerUserId: ada } }}
        members={members}
      />,
    );
    await retype('Name', 'Mine');
    await userEvent.selectOptions(field('Owner'), eve);
    await press('Save changes');

    expect(warning().textContent).toContain('Name is now “Theirs”.');
    expect(warning().textContent).toContain('Owner is now no one.');
    await press('Save mine');
    expect(bodyOf(fetchMock, 2)).toEqual({
      name: 'Mine',
      ownerUserId: eve,
      expected: { name: 'Theirs', ownerUserId: null },
    });
    expect(status()).toBe('Saved.');
  });

  it('works the same for a checkpoint, and shows the ticks it was merged with', async () => {
    const stored = {
      title: 'Rigging',
      dueDate: '2027-01-01',
      assigneeUserIds: [] as string[],
    };
    const fetchMock = replies(
      clash('title', 'dueDate'),
      json(200, {
        checkpoint: { ...stored, title: 'Theirs', dueDate: null },
      }),
      json(200, {
        checkpoint: {
          title: 'Mine',
          dueDate: null,
          assigneeUserIds: [ada, eve],
        },
      }),
    );
    render(
      <CheckpointForm
        slug="acme"
        initiativeId="i1"
        workstreamId="w1"
        checkpoint={{ id: 'c1', initial: stored }}
        members={members}
      />,
    );
    await retype('Title', 'Mine');
    await userEvent.click(field('Ada'));
    await press('Save changes');

    expect(bodyOf(fetchMock, 0)).toEqual({
      title: 'Mine',
      assigneeUserIds: [ada],
      expected: { title: 'Rigging', assigneeUserIds: [] },
    });
    expect(warning().textContent).toContain('Due date is now not set.');
    await press('Save mine');
    expect(field('Ada').checked).toBe(true);
    expect(field('Eve').checked).toBe(true);
  });

  it.each([
    ['check', 'readinessCheck'],
    ['decision', 'decision'],
  ] as const)('works the same for a %s', async (type, key) => {
    const theirs = { title: 'Theirs', ownerUserId: gone, dueDate: null };
    const fetchMock = replies(
      clash('title', 'ownerUserId'),
      json(200, { [key]: theirs }),
      json(200, { [key]: { ...theirs, title: 'Mine' } }),
    );
    render(
      <RecordForm
        type={type}
        url="/v1/x/r1"
        backHref="/back"
        initial={{ title: 'Old', ownerUserId: ada, dueDate: '' }}
        members={members}
      />,
    );
    await retype('Title', 'Mine');
    await userEvent.selectOptions(field('Owner'), eve);
    await press('Save changes');

    expect(warning().textContent).toContain('Title is now “Theirs”.');
    expect(warning().textContent).toContain('Owner is now a former member.');
    await press('Save mine');
    expect(bodyOf(fetchMock, 2)).toEqual({
      title: 'Mine',
      ownerUserId: eve,
      expected: { title: 'Theirs', ownerUserId: gone },
    });
  });
});

describe('a delete that someone else got in front of', () => {
  const seen = '2027-01-01T10:00:00.000Z';
  const later = '2027-01-01T10:05:00.000Z';
  const open = () =>
    render(
      <RecordActions
        url="/v1/x/k1"
        noun="check"
        backHref="/back"
        commands={checkCommands('pending')}
        updatedAt={seen}
      />,
    );
  const refused = () => [
    clash(),
    json(200, { readinessCheck: { updatedAt: later } }),
  ];
  const deleteTwice = async () => {
    await press('Delete check');
    await press('Confirm delete');
  };

  it('says so, deletes nothing, and offers to delete anyway', async () => {
    const fetchMock = replies(
      ...refused(),
      new Response(null, { status: 204 }),
    );
    open();
    await deleteTwice();

    expect(warning().textContent).toContain(
      'Someone else changed this check since you opened it, so it was not deleted.',
    );
    expect(document.activeElement).toBe(warning());
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.refresh).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Confirm delete' })).toBeNull();

    await press('Delete anyway');
    expect(fetchMock.mock.calls[2]![0]).toBe(
      `/v1/x/k1?unchangedSince=${encodeURIComponent(later)}`,
    );
    expect(router.replace).toHaveBeenCalledWith('/back');
  });

  it('gives focus back to the delete button on “Keep the check”', async () => {
    replies(...refused());
    open();
    await deleteTwice();
    await press('Keep the check');

    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Delete check');
  });

  it('drops the warning when another button is pressed', async () => {
    replies(...refused(), json(200, { readinessCheck: {} }));
    open();
    await deleteTwice();
    await userEvent.type(field('Tested version or commit'), 'v1');
    await press('Mark passed');

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete check' })).toBeTruthy();
  });

  it('says it failed when the record cannot be read again', async () => {
    replies(clash(), json(500, {}));
    open();
    await deleteTwice();

    expect(warning().textContent).toContain('Check your connection');
    expect(screen.queryByRole('button', { name: 'Delete anyway' })).toBeNull();
  });
});
