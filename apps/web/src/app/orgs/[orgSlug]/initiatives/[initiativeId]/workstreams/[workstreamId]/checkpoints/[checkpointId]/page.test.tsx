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
const attachments = vi.hoisted(() => ({ fetchAttachments: vi.fn() }));
const members = vi.hoisted(() => ({
  fetchMembers: vi.fn(),
  fetchFormerNames: vi.fn(),
}));

vi.mock('../../../../../../../../../session', () => session);
vi.mock('../../../../../../../../../organizations', () => organizations);
vi.mock('../../../../../../../../../initiatives', () => ({
  ...initiatives,
  cursorFromSearch: (value: string | undefined) => value,
}));
vi.mock('../../../../../../../../../workstreams', () => workstreams);
vi.mock('../../../../../../../../../attachments', () => attachments);
vi.mock('../../../../../../../../../checkpoints', () => checkpoints);
vi.mock('../../../../../../../../../members', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...members,
}));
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
  members.fetchFormerNames.mockReset();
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
  members.fetchFormerNames.mockResolvedValue({});
  members.fetchMembers.mockResolvedValue([
    { userId: me, name: 'Ada', email: 'ada@example.com' },
  ]);
  attachments.fetchAttachments.mockResolvedValue({
    items: [],
    virusScanning: false,
  });
}

const storedFile = (uploadedByUserId: string | null) => ({
  id: 'f1',
  status: 'ready' as const,
  checkpointId: 'c1',
  fileName: 'berth.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2048,
  uploadedByUserId,
  createdAt: '2026-12-24T09:32:00.000Z',
});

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

  it.each([
    ['owner', [], true],
    ['contributor', [me], true],
    ['contributor', [], false],
    ['viewer', [me], false],
  ])(
    'offers a %s assigned %j an upload: %s',
    async (role, assignees, offered) => {
      arrange(role, 'w1', assignees);

      const html = await open();

      expect(html).toContain('There are no files yet.');
      expect(html.includes('type="file"')).toBe(offered);
    },
  );

  it.each([
    ['owner', me, 'added by you', true],
    ['owner', 'u2', 'added by a former member', true],
    ['viewer', null, '24 December 2026, 09:32 UTC</p>', false],
  ])(
    'shows a %s a file added by %s as "%s"',
    async (role, uploader, text, deletes) => {
      arrange(role);
      attachments.fetchAttachments.mockResolvedValue({
        items: [storedFile(uploader)],
        virusScanning: true,
      });

      const html = await open();

      expect(html).toContain('2 KB');
      expect(html).toContain(text);
      expect(html).toContain('aria-label="Download berth.pdf"');
      expect(html.includes('aria-label="Delete berth.pdf"')).toBe(deletes);
      // The form says what the API says about scanning.
      expect(html.includes('checked for viruses')).toBe(deletes);
    },
  );

  it('names to an owner those who left: an assignee and who added a file', async () => {
    arrange('owner', 'w1', ['u2']);
    members.fetchFormerNames.mockResolvedValue({
      u2: 'Cleo (former member)',
    });
    attachments.fetchAttachments.mockResolvedValue({
      items: [storedFile('u2')],
      virusScanning: true,
    });

    const html = await open();

    expect(html).toContain('added by Cleo (former member)');
    // Among the assignees the form offers, still ticked.
    expect(html).toMatch(/checked=""[^>]*\/>Cleo \(former member\)/);
    expect(html).not.toContain('Former member (not active)');
  });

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
