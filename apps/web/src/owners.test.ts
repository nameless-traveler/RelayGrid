import { describe, expect, it } from 'vitest';

import { ownerText } from './owners';

const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const someoneElse = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';

describe('ownerText', () => {
  it('is nothing without an owner, and "Owned by you" for the visitor, names or not', () => {
    expect(ownerText(null, me, { [me]: 'Me' })).toBeNull();
    expect(ownerText(me, me, undefined)).toBe('Owned by you');
    expect(ownerText(me, me, { [me]: 'Me' })).toBe('Owned by you');
  });

  it('is nothing for another owner unless names were given', () => {
    expect(ownerText(someoneElse, me, undefined)).toBeNull();
    expect(ownerText(someoneElse, me, { [someoneElse]: 'Eve' })).toBe(
      'Owner: Eve',
    );
    expect(ownerText(someoneElse, me, {})).toBe('Owner: Former member');
  });
});
