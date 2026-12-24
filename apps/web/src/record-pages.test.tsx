import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const initiatives = vi.hoisted(() => ({ fetchInitiative: vi.fn() }));
const checkpoints = vi.hoisted(() => ({ fetchCheckpoint: vi.fn() }));
const readiness = vi.hoisted(() => ({
  fetchCheck: vi.fn(),
  fetchDecision: vi.fn(),
}));
const members = vi.hoisted(() => ({
  fetchMembers: vi.fn(),
  memberName: (member: { name: string }) => member.name,
  ownerNamesOf: (list: Array<{ userId: string; name: string }>) =>
    Object.fromEntries(list.map((member) => [member.userId, member.name])),
}));
const navigation = vi.hoisted(() => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

vi.mock('./session', () => session);
vi.mock('./organizations', () => organizations);
vi.mock('./initiatives', () => initiatives);
vi.mock('./checkpoints', () => checkpoints);
vi.mock('./readiness', () => readiness);
vi.mock('./members', () => members);
vi.mock('next/navigation', () => navigation);

import CheckpointById from './app/orgs/[orgSlug]/checkpoints/[checkpointId]/page';
import DecisionPage, {
  generateMetadata as decisionMetadata,
} from './app/orgs/[orgSlug]/initiatives/[initiativeId]/decisions/[decisionId]/page';
import NewDecisionPage, {
  generateMetadata as newDecisionMetadata,
} from './app/orgs/[orgSlug]/initiatives/[initiativeId]/decisions/new/page';
import CheckPage, {
  generateMetadata as checkMetadata,
} from './app/orgs/[orgSlug]/initiatives/[initiativeId]/workstreams/[workstreamId]/checkpoints/[checkpointId]/checks/[checkId]/page';
import NewCheckPage, {
  generateMetadata as newCheckMetadata,
} from './app/orgs/[orgSlug]/initiatives/[initiativeId]/workstreams/[workstreamId]/checkpoints/[checkpointId]/checks/new/page';

const eve = 'eve';
const params = {
  orgSlug: 'acme',
  initiativeId: 'i1',
  workstreamId: 'w1',
  checkpointId: 'c1',
  checkId: 'k1',
  decisionId: 'd1',
};
const props = (more: Partial<typeof params> = {}) => ({
  params: Promise.resolve({ ...params, ...more }),
});

function arrange(role: string) {
  session.requireUser.mockResolvedValue({ id: 'me' });
  organizations.fetchOrganization.mockResolvedValue({ slug: 'acme', role });
  initiatives.fetchInitiative.mockResolvedValue({ id: 'i1', name: 'Launch' });
  checkpoints.fetchCheckpoint.mockResolvedValue({
    id: 'c1',
    initiativeId: 'i1',
    workstreamId: 'w1',
    title: 'Testing',
  });
  readiness.fetchCheck.mockResolvedValue({
    id: 'k1',
    checkpointId: 'c1',
    title: 'Login works',
    outcome: 'pending',
    testedVersion: null,
    testedNote: null,
    ownerUserId: eve,
  });
  readiness.fetchDecision.mockResolvedValue({
    id: 'd1',
    initiativeId: 'i1',
    title: 'Which provider',
    state: 'open',
    dueDate: null,
    ownerUserId: eve,
  });
  members.fetchMembers.mockResolvedValue([
    { userId: eve, name: 'Eve', email: 'eve@example.com' },
  ]);
}

afterEach(() => {
  members.fetchMembers.mockReset();
});

describe('the pages of one check and one decision', () => {
  it.each([
    ['check', () => CheckPage(props()), 'Mark passed'],
    ['decision', () => DecisionPage(props()), 'Mark decided'],
  ])(
    'give an owner the buttons and the form of a %s',
    async (_, page, button) => {
      arrange('owner');

      const html = renderToStaticMarkup(await page());

      expect(html).toContain(button);
      expect(html).toContain('Save changes');
      expect(html).toContain('Owner: Eve');
    },
  );

  it.each([
    ['check', () => CheckPage(props())],
    ['decision', () => DecisionPage(props())],
  ])(
    'give a viewer the facts of a %s only, naming no other owner',
    async (_, page) => {
      arrange('viewer');

      const html = renderToStaticMarkup(await page());

      expect(members.fetchMembers).not.toHaveBeenCalled();
      expect(html).not.toContain('<button');
      expect(html).not.toContain('Eve');
    },
  );

  it('are not found under another checkpoint, workstream, or initiative', async () => {
    arrange('owner');

    for (const more of [{ initiativeId: 'i2' }, { workstreamId: 'w2' }]) {
      await expect(CheckPage(props(more))).rejects.toThrow('not-found');
      await expect(NewCheckPage(props(more))).rejects.toThrow('not-found');
    }

    readiness.fetchCheck.mockResolvedValue({ id: 'k1', checkpointId: 'c2' });
    await expect(CheckPage(props())).rejects.toThrow('not-found');

    readiness.fetchDecision.mockResolvedValue({ initiativeId: 'i2' });
    await expect(DecisionPage(props())).rejects.toThrow('not-found');
  });

  it('are titled by the record and where it is', async () => {
    arrange('owner');

    expect(await checkMetadata(props())).toEqual({
      title: 'Login works · Testing',
    });
    expect(await decisionMetadata(props())).toEqual({
      title: 'Which provider · Launch',
    });
    expect(await newCheckMetadata(props())).toEqual({
      title: 'New readiness check · Testing',
    });
    expect(await newDecisionMetadata(props())).toEqual({
      title: 'New decision · Launch',
    });
  });
});

describe('the forms for a new check and decision', () => {
  it.each([
    ['check', () => NewCheckPage(props()), 'Create check'],
    ['decision', () => NewDecisionPage(props()), 'Create decision'],
  ])(
    'give an operator the form of a %s, and nobody below',
    async (_, page, button) => {
      arrange('operator');
      expect(renderToStaticMarkup(await page())).toContain(button);

      for (const role of ['contributor', 'viewer']) {
        arrange(role);
        members.fetchMembers.mockClear();
        await expect(page()).rejects.toThrow('not-found');
        expect(members.fetchMembers).not.toHaveBeenCalled();
      }
    },
  );
});

describe('a checkpoint by its id', () => {
  it('sends the visitor to where the checkpoint is', async () => {
    arrange('viewer');

    await expect(CheckpointById(props())).rejects.toThrow(
      'redirect:/orgs/acme/initiatives/i1/workstreams/w1/checkpoints/c1',
    );
  });
});
