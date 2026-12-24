import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const initiatives = vi.hoisted(() => ({ fetchInitiative: vi.fn() }));
const workstreams = vi.hoisted(() => ({ fetchWorkstream: vi.fn() }));
const checkpoints = vi.hoisted(() => ({
  fetchCheckpoint: vi.fn(),
  fetchDependencyPage: vi.fn(),
}));
const readiness = vi.hoisted(() => ({
  fetchCheckpointReadiness: vi.fn(),
  fetchCheckPage: vi.fn(),
}));
const members = vi.hoisted(() => ({
  fetchMembers: vi.fn(),
  ownerNamesOf: (list: Array<{ userId: string; name: string }>) =>
    Object.fromEntries(list.map((member) => [member.userId, member.name])),
  memberName: (member: { name: string }) => member.name,
}));

vi.mock('../../../../../../../../../session', () => session);
vi.mock('../../../../../../../../../organizations', () => organizations);
vi.mock('../../../../../../../../../initiatives', () => ({
  ...initiatives,
  cursorFromSearch: (value: string | undefined) => value,
}));
vi.mock('../../../../../../../../../workstreams', () => workstreams);
vi.mock('../../../../../../../../../checkpoints', () => checkpoints);
vi.mock('../../../../../../../../../members', () => members);
vi.mock('../../../../../../../../../readiness', () => readiness);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error('not-found');
  },
}));

import NewCheckpointPage, {
  generateMetadata as newMetadata,
} from '../new/page';

import CheckpointPage, { generateMetadata } from './page';

const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const params = Promise.resolve({
  orgSlug: 'acme',
  initiativeId: 'i1',
  workstreamId: 'w1',
  checkpointId: 'c1',
});
const searchParams = Promise.resolve({ after: 'x' });
const open = async () =>
  renderToStaticMarkup(await CheckpointPage({ params, searchParams }));

afterEach(() => {
  members.fetchMembers.mockReset();
});

function arrange(role: string, workstreamId = 'w1', assignees = [me]) {
  session.requireUser.mockResolvedValue({ id: me });
  organizations.fetchOrganization.mockResolvedValue({ slug: 'acme', role });
  initiatives.fetchInitiative.mockResolvedValue({ id: 'i1', name: 'Dock' });
  workstreams.fetchWorkstream.mockResolvedValue({ id: 'w1', name: 'Customs' });
  checkpoints.fetchCheckpoint.mockResolvedValue({
    id: 'c1',
    workstreamId,
    title: 'Berth ready',
    status: 'not_started',
    dueDate: null,
    assigneeUserIds: assignees,
  });
  checkpoints.fetchDependencyPage.mockResolvedValue({
    items: [],
    nextCursor: null,
  });
  readiness.fetchCheckpointReadiness.mockResolvedValue({
    asOf: '2026-12-24',
    level: 'on_track',
    checks: { passed: 1, failed: 0, pending: 1 },
    reasons: [],
    moreReasons: 0,
  });
  readiness.fetchCheckPage.mockResolvedValue({
    items: [
      {
        id: 'k1',
        checkpointId: 'c1',
        title: 'Crane tested',
        outcome: 'passed',
        testedVersion: null,
        testedNote: null,
        ownerUserId: me,
      },
    ],
    nextCursor: null,
  });
  members.fetchMembers.mockResolvedValue([
    { userId: me, name: 'Ada', email: 'ada@example.com' },
  ]);
}

describe('CheckpointPage', () => {
  it('gives an owner the commands, the form, and the dependencies', async () => {
    arrange('owner');

    const html = await open();

    expect(html).toContain('<h1>Berth ready</h1>');
    expect(html).toContain('Complete');
    expect(html).toContain('Save changes');
    expect(html).toContain('Ada (ada@example.com)');
    expect(html).toContain('There are no more dependencies.');
    expect(checkpoints.fetchDependencyPage).toHaveBeenCalledWith(
      'acme',
      'c1',
      'x',
    );
  });

  it('gives a viewer no controls and no members, and says when the work is theirs', async () => {
    arrange('viewer');

    const html = await open();

    expect(members.fetchMembers).not.toHaveBeenCalled();
    expect(html).not.toContain('<button');
    expect(html).toContain('<dd>You</dd>');

    arrange('viewer', 'w1', []);
    expect(await open()).not.toContain('Assignee');
  });

  it.each([
    ['owner', true],
    ['viewer', false],
  ])(
    'shows how far testing has got and the checks, offering a new one only to a %s who manages: %s',
    async (role, manages) => {
      arrange(role);

      const html = await open();

      expect(html).toContain('Partially tested: 1 of 2 checks passed');
      expect(html).toContain('Crane tested');
      expect(html).toContain('Owned by you');
      expect(html).toContain('/checkpoints/c1/checks/k1"');
      expect(html.includes('New readiness check')).toBe(manages);
    },
  );

  it('asks for the page of checks the address names', async () => {
    arrange('owner');

    await CheckpointPage({
      params,
      searchParams: Promise.resolve({ checks: 'k9' }),
    });

    expect(readiness.fetchCheckPage).toHaveBeenLastCalledWith(
      'acme',
      'c1',
      'k9',
    );
  });

  it('is not found under a workstream the checkpoint is not in', async () => {
    arrange('owner', 'w2');

    await expect(open()).rejects.toThrow('not-found');
  });

  it('puts the checkpoint and its workstream in the title', async () => {
    arrange('owner');

    expect(await generateMetadata({ params, searchParams })).toEqual({
      title: 'Berth ready · Customs',
    });
  });
});

describe('NewCheckpointPage', () => {
  it('gives an operator the form', async () => {
    arrange('operator');

    const html = renderToStaticMarkup(await NewCheckpointPage({ params }));

    expect(html).toContain('<h1>New checkpoint</h1>');
    expect(html).toContain('Create checkpoint');
    expect(await newMetadata({ params })).toEqual({
      title: 'New checkpoint · Customs',
    });
  });

  it.each(['contributor', 'viewer'])('is not there for a %s', async (role) => {
    arrange(role);

    await expect(NewCheckpointPage({ params })).rejects.toThrow('not-found');
    expect(members.fetchMembers).not.toHaveBeenCalled();
  });
});
