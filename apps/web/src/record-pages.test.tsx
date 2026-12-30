import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ requireUser: vi.fn() }));
const organizations = vi.hoisted(() => ({ fetchOrganization: vi.fn() }));
const initiatives = vi.hoisted(() => ({
  fetchInitiative: vi.fn(),
  cursorFromSearch: () => undefined,
}));
const checkpoints = vi.hoisted(() => ({ fetchCheckpoint: vi.fn() }));
const readiness = vi.hoisted(() => ({
  fetchCheck: vi.fn(),
  fetchCheckReviews: vi.fn(),
  fetchDecision: vi.fn(),
}));
const members = vi.hoisted(() => ({
  fetchMembers: vi.fn(),
  fetchFormerNames: vi.fn(),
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
vi.mock('./members', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...members,
}));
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
  searchParams: Promise.resolve({}),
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
  readiness.fetchCheckReviews.mockResolvedValue({
    items: [],
    nextCursor: null,
  });
  readiness.fetchDecision.mockResolvedValue({
    id: 'd1',
    initiativeId: 'i1',
    title: 'Which provider',
    state: 'open',
    dueDate: null,
    ownerUserId: eve,
  });
  members.fetchFormerNames.mockResolvedValue({});
  members.fetchMembers.mockResolvedValue([
    { userId: eve, name: 'Eve', email: 'eve@example.com' },
  ]);
}

afterEach(() => {
  members.fetchMembers.mockReset();
  members.fetchFormerNames.mockReset();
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

  it('give a contributor who owns a check the result buttons only', async () => {
    arrange('contributor');
    readiness.fetchCheck.mockResolvedValue({
      id: 'k1',
      checkpointId: 'c1',
      title: 'Login works',
      outcome: 'passed',
      testedVersion: 'build-12',
      testedNote: null,
      ownerUserId: 'me',
    });

    const html = renderToStaticMarkup(await CheckPage(props()));

    expect(html).toContain('Passed again');
    expect(html).toContain('Mark failed');
    expect(html).not.toContain('Reset to pending');
    expect(html).not.toContain('Delete check');
    expect(html).not.toContain('Save changes');
    expect(members.fetchMembers).not.toHaveBeenCalled();
  });

  it('show the history of a check, naming only whom the API named', async () => {
    const review = {
      id: 'r1',
      action: 'passed',
      title: 'Sign-in works',
      testedVersion: 'build-12',
      testedNote: 'Payments not built yet',
      reviewer: { userId: eve, name: 'Asha' },
      createdAt: '2026-12-24T09:32:11.000Z',
    };
    arrange('owner');
    readiness.fetchCheckReviews.mockResolvedValue({
      items: [review, { ...review, id: 'r2', reviewer: null }],
      nextCursor: 'more',
    });

    const html = renderToStaticMarkup(await CheckPage(props()));

    for (const text of [
      'Passed on version build-12',
      'Titled then: Sign-in works',
      'Payments not built yet',
      'Reviewed by Asha',
      'Reviewed by another member',
      '24 December 2026, 09:32 UTC',
      'checks/k1?reviews=more',
    ]) {
      expect(html).toContain(text);
    }
    expect(readiness.fetchCheckReviews).toHaveBeenLastCalledWith(
      'acme',
      'k1',
      undefined,
    );
  });

  it('name to an owner a former member who owns and reviewed', async () => {
    arrange('owner');
    members.fetchMembers.mockResolvedValue([]);
    members.fetchFormerNames.mockResolvedValue({
      [eve]: 'Asha (former member)',
    });
    readiness.fetchCheckReviews.mockResolvedValue({
      items: [
        {
          id: 'r1',
          action: 'passed',
          title: null,
          testedVersion: 'build-12',
          testedNote: null,
          reviewer: { userId: eve, name: 'Asha' },
          createdAt: '2026-12-24T09:32:11.000Z',
        },
      ],
      nextCursor: null,
    });

    for (const Page of [CheckPage, DecisionPage]) {
      const html = renderToStaticMarkup(await Page(props()));

      expect(html).toContain('Owner: Asha (former member)');
      // The form keeps them as the owner, by name.
      expect(html).toMatch(/selected="">Asha \(former member\)</);
    }

    expect(renderToStaticMarkup(await CheckPage(props()))).toContain(
      'Reviewed by Asha (former member)',
    );
  });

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
