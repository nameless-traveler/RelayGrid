import { initiativeStatuses } from '@relaygrid/contracts';
import { describe, expect, it } from 'vitest';

import {
  canCreateInitiatives,
  listHref,
  newHref,
  statusLabel,
  statusOptions,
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

describe('canCreateInitiatives', () => {
  it('is for owners and operators only, as the API is', () => {
    expect(
      ['owner', 'operator', 'contributor', 'viewer', ''].map(
        canCreateInitiatives,
      ),
    ).toEqual([true, true, false, false, false]);
  });
});
