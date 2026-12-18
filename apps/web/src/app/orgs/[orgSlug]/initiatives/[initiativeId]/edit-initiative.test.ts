import { describe, expect, it } from 'vitest';

import {
  checkChanges,
  valuesOf,
  type InitiativeValues,
} from './edit-initiative';

const owner = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const other = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';

const initial: InitiativeValues = {
  name: 'Dock upgrade',
  status: 'active',
  startDate: '2026-01-05',
  dueDate: '2026-02-01',
  ownerUserId: owner,
};

describe('valuesOf', () => {
  it('holds the initiative as the inputs show it, with no date and no owner as empty text', () => {
    const initiative = {
      id: 'i1',
      name: 'Dock upgrade',
      status: 'planned',
      startDate: null,
      dueDate: '2026-02-01',
      ownerUserId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    } as never;

    expect(valuesOf(initiative)).toEqual({
      name: 'Dock upgrade',
      status: 'planned',
      startDate: '',
      dueDate: '2026-02-01',
      ownerUserId: '',
    });
  });
});

describe('checkChanges', () => {
  it('finds nothing to send when nothing differs, even a name that only gained spaces', () => {
    expect(checkChanges(initial, initial)).toEqual({ kind: 'nothing' });
    expect(
      checkChanges(initial, { ...initial, name: '  Dock upgrade ' }),
    ).toEqual({ kind: 'nothing' });
  });

  it('sends only the fields that differ', () => {
    expect(checkChanges(initial, { ...initial, status: 'on_hold' })).toEqual({
      kind: 'change',
      body: { status: 'on_hold' },
      next: { ...initial, status: 'on_hold' },
    });
    expect(
      checkChanges(initial, {
        ...initial,
        ownerUserId: other,
        dueDate: '2026-03-01',
      }),
    ).toEqual({
      kind: 'change',
      body: { dueDate: '2026-03-01', ownerUserId: other },
      next: { ...initial, dueDate: '2026-03-01', ownerUserId: other },
    });
  });

  it('sends the name trimmed, and keeps it trimmed in the values it saves', () => {
    expect(
      checkChanges(initial, { ...initial, name: '  Dock rebuild ' }),
    ).toEqual({
      kind: 'change',
      body: { name: 'Dock rebuild' },
      next: { ...initial, name: 'Dock rebuild' },
    });
  });

  it('clears a date or the owner with null, and saves them as empty text', () => {
    expect(
      checkChanges(initial, { ...initial, startDate: '', ownerUserId: '' }),
    ).toEqual({
      kind: 'change',
      body: { startDate: null, ownerUserId: null },
      next: { ...initial, startDate: '', ownerUserId: '' },
    });
  });

  it('can set a date and an owner where there were none', () => {
    const bare = { ...initial, startDate: '', dueDate: '', ownerUserId: '' };

    expect(
      checkChanges(bare, {
        ...bare,
        startDate: '2026-01-05',
        ownerUserId: owner,
      }),
    ).toMatchObject({
      kind: 'change',
      body: { startDate: '2026-01-05', ownerUserId: owner },
    });
  });

  it('refuses an empty name, and one that is too long or has a control character', () => {
    expect(checkChanges(initial, { ...initial, name: '   ' })).toEqual({
      kind: 'problems',
      problems: { name: 'Enter a name for the initiative.' },
    });
    expect(
      checkChanges(initial, { ...initial, name: 'x'.repeat(201) }),
    ).toMatchObject({
      kind: 'problems',
      problems: {
        name: expect.stringContaining('characters or fewer') as string,
      },
    });
    expect(
      checkChanges(initial, { ...initial, name: 'two\u0007parts' }),
    ).toEqual({
      kind: 'problems',
      problems: { name: 'Use one line of text, without control characters.' },
    });
  });

  it('refuses a date that is not a date or is out of range', () => {
    expect(
      checkChanges(initial, { ...initial, startDate: '2026-13-45' }),
    ).toMatchObject({
      kind: 'problems',
      problems: {
        startDate: expect.stringContaining('Enter a date') as string,
      },
    });
    expect(
      checkChanges(initial, { ...initial, dueDate: '1999-12-31' }),
    ).toMatchObject({
      kind: 'problems',
      problems: { dueDate: expect.stringContaining('Enter a date') as string },
    });
  });

  it('refuses a due date before the start date, whichever of the two changed', () => {
    const message = 'The due date cannot be before the start date.';

    expect(
      checkChanges(initial, { ...initial, dueDate: '2026-01-04' }),
    ).toEqual({ kind: 'problems', problems: { dueDate: message } });
    expect(
      checkChanges(initial, { ...initial, startDate: '2026-02-02' }),
    ).toEqual({ kind: 'problems', problems: { dueDate: message } });
    expect(
      checkChanges(initial, { ...initial, startDate: '2026-02-01' }),
    ).toMatchObject({ kind: 'change' });
  });

  it('does not compare a date range when one end is cleared', () => {
    expect(checkChanges(initial, { ...initial, startDate: '' })).toMatchObject({
      kind: 'change',
      body: { startDate: null },
    });
    expect(checkChanges(initial, { ...initial, dueDate: '' })).toMatchObject({
      kind: 'change',
      body: { dueDate: null },
    });
  });

  it('shows every field problem at once', () => {
    const checked = checkChanges(initial, {
      ...initial,
      name: '',
      startDate: 'nope',
    });

    expect(checked).toMatchObject({
      kind: 'problems',
      problems: {
        name: expect.any(String) as string,
        startDate: expect.any(String) as string,
      },
    });
  });

  it('leaves a status that is not one of the choices to the schema', () => {
    expect(checkChanges(initial, { ...initial, status: 'done' })).toMatchObject(
      {
        kind: 'problems',
      },
    );
  });
});
