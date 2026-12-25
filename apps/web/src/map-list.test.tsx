import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { DeliveryMap } from './delivery-map';
import { filterChoices } from './map-filters';
import { MapList } from './map-list';

const map: DeliveryMap = {
  asOf: '2026-01-01',
  initiative: { id: 'i1', name: 'Launch', status: 'active', dueDate: null },
  workstreams: [{ id: 'w1', name: 'Yard' }],
  checkpoints: [
    {
      id: 'c1',
      title: 'Gate',
      workstreamId: 'w1',
      status: 'not_started',
      dueDate: '2026-02-01',
      completedAt: null,
      level: 'blocked',
      checks: { passed: 1, failed: 1, pending: 0 },
      assigneeUserIds: ['me', 'u2', 'left'],
      blockers: [
        {
          id: 'b1',
          title: 'Parts',
          status: 'in_progress',
          workstreamId: 'w9',
          initiativeId: 'i2',
        },
      ],
      moreBlockers: 2,
    },
  ],
  moreCheckpoints: 0,
};
const any = { workstream: '', owner: '', status: '', risk: '' };

const html = (
  more: Partial<Parameters<typeof MapList>[0]> = {},
  names: Record<string, string> | undefined = { me: 'Ada', u2: 'Ben' },
) =>
  renderToStaticMarkup(
    <MapList
      slug="acme"
      map={map}
      userId="me"
      names={names}
      choices={filterChoices(map.workstreams, 'me', undefined)}
      filters={any}
      {...more}
    />,
  );

describe('MapList', () => {
  it('names each checkpoint, what it depends on, and where both are', () => {
    const page = html();

    for (const text of [
      'href="/orgs/acme/initiatives/i1/workstreams/w1/checkpoints/c1"',
      'href="/orgs/acme/checkpoints/b1"',
      'Blocked',
      'Due 2026-02-01',
      '1 of 2 checks passed, 1 failed, 0 pending.',
      'Assigned to you, Ben, Former member',
      'in another initiative',
      'Showing 1 of 1',
      'action="/orgs/acme/initiatives/i1/map#results"',
    ]) {
      expect(page).toContain(text);
    }
    expect(page).not.toContain('Clear filters');
  });

  it('tells a contributor of their own assignment only', () => {
    const page = html({ names: undefined });

    expect(page).toContain('Assigned to you');
    expect(page).not.toContain('Ben');
    expect(page).not.toContain('Former member');
  });

  it('says when filters, or the cap, leave checkpoints out', () => {
    const page = html({
      filters: { ...any, risk: 'on_track' },
      map: { ...map, moreCheckpoints: 4 },
    });

    expect(page).toContain('No checkpoint matches these filters.');
    expect(page).toContain('Clear filters');
    expect(page).toContain('4 more that are less severe');
    expect(html({ map: { ...map, checkpoints: [] } })).toContain(
      'This initiative has no checkpoints yet.',
    );
  });
});
