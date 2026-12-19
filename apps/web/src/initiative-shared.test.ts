import { initiativeStatuses } from '@relaygrid/contracts';
import { describe, expect, it } from 'vitest';

import {
  canManageInitiatives,
  detailHref,
  listHref,
  newHref,
  newWorkstreamHref,
  statusLabel,
  statusOptions,
  workstreamHref,
} from './initiative-shared';

describe('statusLabel and statusOptions', () => {
  it('say each status in words, in the contract’s order', () => {
    expect(initiativeStatuses.map(statusLabel)).toEqual([
      'Planned',
      'Active',
      'On hold',
      'Completed',
      'Cancelled',
    ]);
    expect(statusOptions.map((option) => option.value)).toEqual([
      ...initiativeStatuses,
    ]);
    expect(statusOptions.map((option) => option.label)).toEqual(
      initiativeStatuses.map(statusLabel),
    );
  });
});

describe('listHref and newHref', () => {
  it('are the list and the create page, with the slug and cursor encoded', () => {
    expect(listHref('acme')).toBe('/orgs/acme/initiatives');
    expect(listHref('acme', 'a+b=')).toBe(
      '/orgs/acme/initiatives?after=a%2Bb%3D',
    );
    expect(listHref('a b')).toBe('/orgs/a%20b/initiatives');
    expect(newHref('acme')).toBe('/orgs/acme/initiatives/new');
  });
});

describe('detailHref', () => {
  it('is the list address and the initiative id, both encoded', () => {
    expect(detailHref('acme', 'abc-123')).toBe(
      '/orgs/acme/initiatives/abc-123',
    );
    expect(detailHref('a b', 'x/y')).toBe('/orgs/a%20b/initiatives/x%2Fy');
  });
});

describe('detailHref with a cursor, and the workstream addresses', () => {
  it('name a later page of the workstreams, the create page, and one workstream, all encoded', () => {
    expect(detailHref('acme', 'i1', 'a+b=')).toBe(
      '/orgs/acme/initiatives/i1?after=a%2Bb%3D',
    );
    expect(newWorkstreamHref('a b', 'i1')).toBe(
      '/orgs/a%20b/initiatives/i1/workstreams/new',
    );
    expect(workstreamHref('acme', 'i1', 'w/1')).toBe(
      '/orgs/acme/initiatives/i1/workstreams/w%2F1',
    );
  });
});

describe('canManageInitiatives', () => {
  it('is for owners and operators only, as the API is for creating and changing', () => {
    expect(
      ['owner', 'operator', 'contributor', 'viewer', ''].map(
        canManageInitiatives,
      ),
    ).toEqual([true, true, false, false, false]);
  });
});
