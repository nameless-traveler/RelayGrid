// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { DependencyList } from './dependency-list';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const at = '2026-01-01T00:00:00.000Z';
const [here, other, initiative, workstream, edge] = [1, 2, 3, 4, 5].map(id);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockReset();
  router.refresh.mockReset();
});

const record = { createdAt: at, updatedAt: at, ownerUserId: null };
const checkpoint = (checkpointId: string, title: string) => ({
  id: checkpointId,
  workstreamId: workstream,
  initiativeId: initiative,
  title,
  status: 'not_started',
  dueDate: null,
  assigneeUserIds: [],
  completedAt: null,
  createdAt: at,
  updatedAt: at,
});
const lists: Record<string, unknown> = {
  '/v1/orgs/acme/initiatives': {
    items: [
      {
        ...record,
        id: initiative,
        name: 'Dock',
        status: 'planned',
        startDate: null,
        dueDate: null,
      },
    ],
    nextCursor: null,
  },
  [`/v1/orgs/acme/initiatives/${initiative}/workstreams`]: {
    items: [
      { ...record, id: workstream, initiativeId: initiative, name: 'Customs' },
    ],
    nextCursor: null,
  },
};
const checkpointsUrl = `/v1/orgs/acme/initiatives/${initiative}/workstreams/${workstream}/checkpoints`;

/** Answers reads from the lists above (checkpoints in two pages) and writes with `reply`. */
function api(reply: () => Response) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const [path, query] = url.split('?');

    if (init !== undefined) {
      return Promise.resolve(reply());
    }

    const body =
      path === checkpointsUrl
        ? query!.includes('cursor')
          ? { items: [checkpoint(other!, 'Survey')], nextCursor: null }
          : { items: [checkpoint(here!, 'This one')], nextCursor: 'next' }
        : lists[path!];

    return Promise.resolve(new Response(JSON.stringify(body)));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const writes = (fetchMock: ReturnType<typeof api>) =>
  fetchMock.mock.calls.filter(([, init]) => init !== undefined);

const show = (items: unknown[] = []) =>
  render(
    <DependencyList
      slug="acme"
      page={{ items: items as never, nextCursor: null }}
      firstHref="/here"
      edit={{
        checkpointId: here!,
        start: { initiativeId: initiative!, workstreamId: workstream! },
      }}
    />,
  );

const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

async function choose(relation = 'This checkpoint is blocked by') {
  await press('Add a dependency');
  await userEvent.selectOptions(screen.getByLabelText('Relation'), relation);
  await screen.findByRole('option', { name: 'Survey' });
  await userEvent.selectOptions(screen.getByLabelText('Checkpoint'), 'Survey');
}

const refused = (status: number, code?: string) => () =>
  new Response(
    JSON.stringify({
      error: {
        code: 'validation_failed',
        message: 'SERVER WORDS',
        correlationId: 'c',
        fields: code ? [{ path: 'toCheckpointId', code }] : [],
      },
    }),
    { status },
  );

describe('adding a dependency', () => {
  it('reads nothing until it is opened', () => {
    const fetchMock = api(refused(500));
    show();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['This checkpoint is blocked by', other, here],
    ['This checkpoint blocks', here, other],
  ])('sends "%s" the right way round', async (relation, from, to) => {
    const fetchMock = api(() => new Response('{}', { status: 201 }));
    show();

    await choose(relation);
    // Every page was read, and the checkpoint of the page is not a choice.
    expect(screen.queryByRole('option', { name: 'This one' })).toBeNull();
    await press('Add dependency');

    expect(writes(fetchMock)).toEqual([
      [
        '/v1/orgs/acme/dependencies',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            fromCheckpointId: from,
            toCheckpointId: to,
          }),
        }),
      ],
    ]);
    expect(screen.getByText('Dependency added.')).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it('asks for a checkpoint without a request', async () => {
    const fetchMock = api(refused(500));
    show();

    await press('Add a dependency');
    await press('Add dependency');

    expect(screen.getByRole('alert').textContent).toBe('Choose a checkpoint.');
    expect(writes(fetchMock)).toEqual([]);
  });

  it('empties the lower choices when the initiative is unchosen', async () => {
    api(refused(500));
    show();

    await choose();
    await userEvent.selectOptions(screen.getByLabelText('Initiative'), '');

    expect(screen.queryByRole('option', { name: 'Survey' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Customs' })).toBeNull();
  });

  it.each([
    [refused(400, 'would_create_cycle'), 'make a loop'],
    [refused(400, 'duplicate_dependency'), 'already exists'],
    [refused(400), 'could not save'],
    [refused(404), 'no longer exists'],
    [refused(403), 'Only owners and operators'],
  ])('explains a refusal (%#)', async (reply, text) => {
    api(reply);
    show();

    await choose();
    await press('Add dependency');

    expect(screen.getByRole('alert').textContent).toContain(text);
    expect(document.activeElement).toBe(screen.getByRole('alert'));
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('sends a signed-out visitor to sign-in', async () => {
    api(refused(401));
    show();

    await choose();
    await press('Add dependency');

    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('says when a list cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('{}', { status: 500 }))),
    );
    show();

    await press('Add a dependency');

    expect((await screen.findByRole('alert')).textContent).toContain(
      'could not be read',
    );
  });
});

describe('removing a dependency', () => {
  const item = {
    id: edge,
    direction: 'blocks',
    createdAt: at,
    checkpoint: {
      ...checkpoint(other!, 'Survey'),
      workstreamName: 'Customs',
      initiativeId: initiative,
      initiativeName: 'Dock',
    },
  };
  const remove = () => press('Remove dependency on Survey');

  it.each([
    [204, 'Dependency removed.'],
    [404, 'That dependency was already removed.'],
  ])('sends a DELETE with no body, and says so (%s)', async (status, text) => {
    const fetchMock = api(() => new Response(null, { status }));
    show([item]);

    await remove();

    expect(writes(fetchMock)).toEqual([
      [`/v1/orgs/acme/dependencies/${edge}`, { method: 'DELETE' }],
    ]);
    expect(document.activeElement?.textContent).toBe(text);
    expect(router.refresh).toHaveBeenCalled();
  });

  it('sends a signed-out visitor to sign-in', async () => {
    api(refused(401));
    show([item]);

    await remove();

    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('explains a failure, and a request that never arrives', async () => {
    api(refused(500));
    show([item]);

    await remove();
    expect(screen.getByRole('alert').textContent).toContain('could not save');

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    await remove();
    expect(screen.getByRole('alert').textContent).toContain('could not save');
  });
});
