import { describe, expect, it } from 'vitest';

import type { MapCheckpoint } from './delivery-map';
import {
  filterCheckpoints,
  filterChoices,
  filtersFromSearch,
  isFiltered,
  mapHref,
  showFromSearch,
  mapViewHref,
  viewFromSearch,
  noOwner,
} from './map-filters';

const workstreams = [{ id: 'w1', name: 'Yard' }];
const people = [{ value: 'u2', label: 'Ben' }];
const manager = filterChoices(workstreams, 'me', people);
const member = filterChoices(workstreams, 'me', undefined);
const any = { workstream: '', owner: '', status: '', risk: '' };

const checkpoint = (id: string, more: Partial<MapCheckpoint>) =>
  ({
    id,
    workstreamId: 'w1',
    status: 'not_started',
    level: 'on_track',
    assigneeUserIds: [],
    ...more,
  }) as MapCheckpoint;
const all = [
  checkpoint('gate', { level: 'blocked', assigneeUserIds: ['u2'] }),
  checkpoint('quay', { workstreamId: 'w2', status: 'in_progress' }),
  checkpoint('done', { status: 'completed', level: 'closed' }),
];
const ids = (filters: Partial<typeof any>) =>
  filterCheckpoints(all, { ...any, ...filters }).map((item) => item.id);

describe('the delivery map filters', () => {
  it('lets only owners and operators ask about other members', () => {
    expect(manager.owner).toEqual([
      { value: noOwner, label: 'No one' },
      ...people,
    ]);
    expect(member.owner).toEqual([{ value: 'me', label: 'Me' }]);
  });

  it('reads the address, ignoring what is not a choice', () => {
    expect(
      filtersFromSearch(
        { workstream: 'w1', owner: 'u2', status: 'completed', risk: 'blocked' },
        manager,
      ),
    ).toEqual({
      workstream: 'w1',
      owner: 'u2',
      status: 'completed',
      risk: 'blocked',
    });

    const ignored = filtersFromSearch(
      { workstream: 'w9', owner: 'u2', status: ['completed'], risk: '' },
      member,
    );
    expect(ignored).toEqual(any);
    expect(isFiltered(ignored)).toBe(false);
  });

  it('keeps what passes every filter, in the order given', () => {
    expect(ids({})).toEqual(['gate', 'quay', 'done']);
    expect(ids({ workstream: 'w2' })).toEqual(['quay']);
    expect(ids({ status: 'completed' })).toEqual(['done']);
    expect(ids({ risk: 'blocked' })).toEqual(['gate']);
    expect(ids({ owner: 'u2' })).toEqual(['gate']);
    expect(ids({ owner: noOwner })).toEqual(['quay', 'done']);
    expect(ids({ owner: 'u2', status: 'completed' })).toEqual([]);
  });

  it('is at the map of its initiative', () => {
    expect(mapHref('acme', 'i1')).toBe('/orgs/acme/initiatives/i1/map');
  });
});

describe('map views', () => {
  const filters = {
    workstream: '',
    owner: 'none',
    status: '',
    risk: 'blocked',
  };

  it('reads the view from the address and falls back to the list', () => {
    expect(viewFromSearch({ view: 'timeline' })).toBe('timeline');
    expect(viewFromSearch({ view: 'other' })).toBe('list');
    expect(viewFromSearch({ view: ['diagram', 'list'] })).toBe('list');
  });

  it('keeps the filters when the view changes', () => {
    expect(mapViewHref('/map', 'diagram', filters)).toBe(
      '/map?view=diagram&owner=none&risk=blocked',
    );
    expect(mapViewHref('/map', 'list', filters)).toBe(
      '/map?owner=none&risk=blocked',
    );
    expect(mapViewHref('/map', 'timeline')).toBe('/map?view=timeline');
    expect(mapViewHref('/map', 'list')).toBe('/map');
  });

  it('shows a page at first, more when asked, and never more than a map holds', () => {
    expect(showFromSearch({})).toBe(100);
    expect(showFromSearch({ show: '200' })).toBe(200);
    expect(showFromSearch({ show: '9999' })).toBe(500);
    for (const show of ['5', '150.5', 'all', ['200', '300']]) {
      expect(showFromSearch({ show })).toBe(100);
    }
    expect(mapViewHref('/map', 'timeline', filters, 200)).toBe(
      '/map?view=timeline&owner=none&risk=blocked&show=200',
    );
  });
});
