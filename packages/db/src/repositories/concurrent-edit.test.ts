import { describe, expect, it } from 'vitest';

import { changedElsewhere, mergedAssignees } from './concurrent-edit.js';

const fields = ['title', 'dueDate'] as const;
const current = { title: 'Theirs', dueDate: null };

describe('changedElsewhere', () => {
  it('names a field that is now neither what was read nor what is wanted', () => {
    expect(
      changedElsewhere(current, { title: 'Mine' }, { title: 'Old' }, fields),
    ).toEqual(['title']);
  });

  it('lets a change through when the field is still as it was read', () => {
    expect(
      changedElsewhere(current, { title: 'Mine' }, { title: 'Theirs' }, fields),
    ).toEqual([]);
  });

  it('is no clash when both made the same change', () => {
    expect(
      changedElsewhere(current, { title: 'Theirs' }, { title: 'Old' }, fields),
    ).toEqual([]);
  });

  it('ignores a field the caller does not change, whatever they read', () => {
    expect(
      changedElsewhere(
        current,
        { dueDate: '2027-01-01' },
        { title: 'Old', dueDate: null },
        fields,
      ),
    ).toEqual([]);
  });

  it('treats a cleared value as a value', () => {
    expect(
      changedElsewhere(
        current,
        { dueDate: '2027-01-01' },
        { dueDate: '2026-01-01' },
        fields,
      ),
    ).toEqual(['dueDate']);
  });

  it('checks nothing for a caller who does not say what they read', () => {
    expect(
      changedElsewhere(current, { title: 'Mine' }, undefined, fields),
    ).toEqual([]);
  });
});

describe('mergedAssignees', () => {
  it('keeps someone else’s tick beside the caller’s', () => {
    expect(mergedAssignees(['a', 'b'], ['a', 'c'], ['a'])).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('keeps someone else’s untick while adding the caller’s', () => {
    expect(mergedAssignees([], ['a', 'c'], ['a'])).toEqual(['c']);
  });

  it('removes only those the caller unticked', () => {
    expect(mergedAssignees(['a', 'b'], [], ['a'])).toEqual(['b']);
  });

  it('counts a tick or untick both made once', () => {
    expect(mergedAssignees(['b'], ['b'], ['a'])).toEqual(['b']);
  });
});
