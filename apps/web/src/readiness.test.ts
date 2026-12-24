import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ read: vi.fn() }));

vi.mock('./checkpoints', () => api);

import {
  fetchCheck,
  fetchCheckPage,
  fetchCheckpointReadiness,
  fetchDecision,
  fetchDecisionPage,
  fetchInitiativeReadiness,
} from './readiness';

const id = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const stamp = '2026-12-24T00:00:00.000Z';
const summary = {
  asOf: '2026-12-24',
  level: 'on_track',
  reasons: [],
  moreReasons: 0,
};
const check = {
  id,
  checkpointId: id,
  title: 'Crane tested',
  outcome: 'pending',
  testedVersion: null,
  testedNote: null,
  ownerUserId: null,
  createdAt: stamp,
  updatedAt: stamp,
};
const decision = {
  id,
  initiativeId: id,
  title: 'Which berth',
  state: 'open',
  ownerUserId: null,
  dueDate: null,
  createdAt: stamp,
  updatedAt: stamp,
};

const asked = () => api.read.mock.lastCall?.[0] as string;

afterEach(() => {
  api.read.mockReset();
});

describe('readiness reads', () => {
  it('asks each summary for its own record, and checks the answer', async () => {
    const checks = { passed: 0, failed: 0, pending: 0 };
    api.read.mockResolvedValue({ readiness: { ...summary, checks } });

    expect(await fetchCheckpointReadiness('a b', 'c/1')).toEqual({
      ...summary,
      checks,
    });
    expect(asked()).toBe('/v1/orgs/a%20b/checkpoints/c%2F1/readiness');

    const checkpoints = { closed: 0, blocked: 0, at_risk: 0, on_track: 0 };
    api.read.mockResolvedValue({ readiness: { ...summary, checkpoints } });

    await fetchInitiativeReadiness('acme', 'i1');
    expect(asked()).toBe('/v1/orgs/acme/initiatives/i1/readiness');

    api.read.mockResolvedValue({ readiness: { level: 'fine' } });
    await expect(fetchInitiativeReadiness('acme', 'i1')).rejects.toThrow();
  });

  it('reads pages of checks and decisions, with the cursor when there is one', async () => {
    api.read.mockResolvedValue({ items: [check], nextCursor: null });
    expect((await fetchCheckPage('acme', 'c1')).items).toEqual([check]);
    expect(asked()).toBe('/v1/orgs/acme/checkpoints/c1/readiness-checks');
    await fetchCheckPage('acme', 'c1', 'a=b');
    expect(asked()).toBe(
      '/v1/orgs/acme/checkpoints/c1/readiness-checks?cursor=a%3Db',
    );

    api.read.mockResolvedValue({ items: [decision], nextCursor: 'n' });
    expect((await fetchDecisionPage('acme', 'i1')).nextCursor).toBe('n');
    expect(asked()).toBe('/v1/orgs/acme/initiatives/i1/decisions');
    await fetchDecisionPage('acme', 'i1', 'x');
    expect(asked()).toBe('/v1/orgs/acme/initiatives/i1/decisions?cursor=x');
  });

  it('reads one check and one decision by id', async () => {
    api.read.mockResolvedValue({ readinessCheck: check });
    expect(await fetchCheck('acme', id)).toEqual(check);
    expect(asked()).toBe(`/v1/orgs/acme/readiness-checks/${id}`);

    api.read.mockResolvedValue({ decision });
    expect(await fetchDecision('acme', id)).toEqual(decision);
    expect(asked()).toBe(`/v1/orgs/acme/decisions/${id}`);
  });
});
