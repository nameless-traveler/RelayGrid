import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { DeliveryMap } from './delivery-map';
import { filterChoices } from './map-filters';
import { MapView } from './map-view';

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
  more: Partial<Parameters<typeof MapView>[0]> = {},
  names: Record<string, string> | undefined = { me: 'Ada', u2: 'Ben' },
) =>
  renderToStaticMarkup(
    <MapView
      slug="acme"
      map={map}
      userId="me"
      names={names}
      choices={filterChoices(map.workstreams, 'me', undefined)}
      filters={any}
      {...more}
    />,
  );

describe('MapView', () => {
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

describe('MapView pictures', () => {
  it('draws a linked mark for each end of a dependency and keeps the view in the form', () => {
    const page = html({ view: 'diagram' });

    for (const text of [
      'aria-label="Gate, Blocked, 2 more not drawn, waits for Parts"',
      'aria-label="Parts, In progress, another initiative"',
      'href="/orgs/acme/checkpoints/b1"',
      '<input type="hidden" name="view" value="diagram"/>',
      'aria-current="page" href="/orgs/acme/initiatives/i1/map?view=diagram"',
    ]) {
      expect(page).toContain(text);
    }
    // The pictures say nothing about who is assigned, and carry no inline style.
    expect(page).not.toContain('Assigned to Ada');
    expect(page).not.toContain('Ben,');
    expect(page).not.toContain('style=');
  });

  it('places each checkpoint on the timeline with its date', () => {
    const page = html({ view: 'timeline' });

    expect(page).toContain('aria-label="Gate, Blocked, Due 2026-02-01"');
    expect(page).toContain('Today 2026-01-01');
    expect(page).not.toContain('Initiative due');
    expect(page).not.toContain('style=');
  });

  it('names a cut title as it is shown, then in full', () => {
    const title = 'Commission the north loading bay doors';
    const long = {
      ...map,
      checkpoints: [{ ...map.checkpoints[0]!, title }],
    };

    expect(html({ view: 'timeline', map: long })).toContain(
      `aria-label="Commission the north l…, Blocked, Due 2026-02-01, in full: ${title}"`,
    );
  });
});

describe('MapView in parts', () => {
  const many = {
    ...map,
    checkpoints: Array.from({ length: 230 }, (_, index) => ({
      ...map.checkpoints[0]!,
      id: `c${index}`,
      title: `Number ${index}`,
      blockers: [],
    })),
  };

  it('shows the first hundred and links to the next, at the first one added', () => {
    const page = html({ map: many });

    expect(page).toContain('Showing 100 of 230.');
    expect(page).toContain('130 more are not shown yet');
    expect(page).toContain('Number 99<');
    expect(page).not.toContain('Number 100<');
    expect(page).toContain(
      'href="/orgs/acme/initiatives/i1/map?show=200#checkpoint-c100">Show 100 more',
    );
  });

  it('offers only what is left, and nothing once all are shown', () => {
    expect(html({ map: many, show: 200, view: 'timeline' })).toContain(
      'href="/orgs/acme/initiatives/i1/map?view=timeline&amp;show=300#results">Show 30 more',
    );
    expect(html({ map: many, show: 300 })).not.toContain(' more</a>');
  });
});
