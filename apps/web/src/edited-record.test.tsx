// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useEditedRecord } from './edited-record';

describe('useEditedRecord', () => {
  it('follows the server in untouched fields and keeps typed ones', () => {
    const first = { title: 'Build', dueDate: '' };
    const { result, rerender } = renderHook(
      (server) => useEditedRecord(server),
      { initialProps: first },
    );

    act(() => result.current.setValues({ ...first, title: 'My draft' }));
    rerender({ title: 'Renamed elsewhere', dueDate: '2027-01-01' });

    expect(result.current.values).toEqual({
      title: 'My draft',
      dueDate: '2027-01-01',
    });
    // A typed field keeps what it was typed over, so a save can tell that
    // someone else changed it; an untouched one moves on.
    expect(result.current.saved).toEqual({
      title: 'Build',
      dueDate: '2027-01-01',
    });
  });

  it('is at one with the server again when both made the same change', () => {
    const first = { title: 'Build' };
    const { result, rerender } = renderHook(
      (server) => useEditedRecord(server),
      { initialProps: first },
    );

    act(() => result.current.setValues({ title: 'Built' }));
    rerender({ title: 'Built' });

    expect(result.current.saved).toEqual({ title: 'Built' });
    expect(result.current.values).toEqual({ title: 'Built' });
  });

  it('applies someone else’s ticks and unticks beside the member’s own', () => {
    const first = { people: ['a', 'b'] };
    const { result, rerender } = renderHook(
      (server) => useEditedRecord(server),
      { initialProps: first },
    );

    // The member ticks c and unticks a; meanwhile b goes and d is added.
    act(() => result.current.setValues({ people: ['b', 'c'] }));
    rerender({ people: ['a', 'd'] });

    expect(result.current.values.people).toEqual(['d', 'c']);
    expect(result.current.saved.people).toEqual(['a', 'd']);
  });

  it('counts the same people in another order as no change', () => {
    const first = { people: ['a', 'b'] };
    const { result, rerender } = renderHook(
      (server) => useEditedRecord(server),
      { initialProps: first },
    );

    act(() => result.current.setValues({ people: ['b', 'a'] }));
    rerender({ people: ['c'] });

    expect(result.current.values.people).toEqual(['c']);
  });
});
