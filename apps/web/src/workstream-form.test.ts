import { describe, expect, it } from 'vitest';

import {
  checkNewWorkstream,
  checkWorkstreamChanges,
  emptyWorkstream,
  valuesOf,
} from './workstream-form';

const owner = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const other = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';
const initial = { name: 'Customs', ownerUserId: owner };

describe('valuesOf', () => {
  it('holds a workstream as the inputs show it, with no owner as empty text', () => {
    const base = { id: 'w1', initiativeId: 'i1', name: 'Customs' };

    expect(valuesOf({ ...base, ownerUserId: owner } as never)).toEqual(initial);
    expect(valuesOf({ ...base, ownerUserId: null } as never)).toEqual({
      name: 'Customs',
      ownerUserId: '',
    });
    expect(emptyWorkstream).toEqual({ name: '', ownerUserId: '' });
  });
});

describe('checkNewWorkstream', () => {
  it('sends the trimmed name, and the owner only when one is chosen', () => {
    expect(checkNewWorkstream({ name: '  Customs ', ownerUserId: '' })).toEqual(
      { kind: 'create', body: { name: 'Customs' } },
    );
    expect(checkNewWorkstream(initial)).toEqual({
      kind: 'create',
      body: { name: 'Customs', ownerUserId: owner },
    });
  });

  it('words a blank, a too long, and a control-character name for a workstream', () => {
    expect(checkNewWorkstream({ name: ' ', ownerUserId: '' })).toEqual({
      kind: 'problems',
      problems: { name: 'Enter a name for the workstream.' },
    });
    expect(
      checkNewWorkstream({ name: 'x'.repeat(121), ownerUserId: '' }),
    ).toMatchObject({
      kind: 'problems',
      problems: {
        name: expect.stringContaining('characters or fewer') as string,
      },
    });
    expect(checkNewWorkstream({ name: 'a\u0007b', ownerUserId: '' })).toEqual({
      kind: 'problems',
      problems: { name: 'Use one line of text, without control characters.' },
    });
  });
});

describe('checkWorkstreamChanges', () => {
  it('finds nothing to send when nothing differs, even a name that only gained spaces', () => {
    expect(checkWorkstreamChanges(initial, initial)).toEqual({
      kind: 'nothing',
    });
    expect(
      checkWorkstreamChanges(initial, { ...initial, name: ' Customs  ' }),
    ).toEqual({ kind: 'nothing' });
  });

  it('sends only the field that differs, the name trimmed, and saves it trimmed', () => {
    expect(
      checkWorkstreamChanges(initial, { ...initial, name: '  Yard ' }),
    ).toEqual({
      kind: 'change',
      body: { name: 'Yard' },
      next: { name: 'Yard', ownerUserId: owner },
    });
    expect(
      checkWorkstreamChanges(initial, { ...initial, ownerUserId: other }),
    ).toEqual({
      kind: 'change',
      body: { ownerUserId: other },
      next: { name: 'Customs', ownerUserId: other },
    });
  });

  it('clears the owner with null, and sets one where there was none', () => {
    expect(
      checkWorkstreamChanges(initial, { ...initial, ownerUserId: '' }),
    ).toEqual({
      kind: 'change',
      body: { ownerUserId: null },
      next: { name: 'Customs', ownerUserId: '' },
    });
    expect(
      checkWorkstreamChanges(
        { name: 'Customs', ownerUserId: '' },
        { name: 'Customs', ownerUserId: owner },
      ),
    ).toMatchObject({ kind: 'change', body: { ownerUserId: owner } });
  });

  it('refuses a blank name and one with a control character, saying why', () => {
    expect(checkWorkstreamChanges(initial, { ...initial, name: '  ' })).toEqual(
      {
        kind: 'problems',
        problems: { name: 'Enter a name for the workstream.' },
      },
    );
    expect(
      checkWorkstreamChanges(initial, { ...initial, name: 'a\u0007' }),
    ).toMatchObject({
      kind: 'problems',
      problems: { name: expect.any(String) as string },
    });
  });
});
