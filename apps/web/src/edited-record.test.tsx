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
    // What a save is compared with is what the server now holds.
    expect(result.current.saved.title).toBe('Renamed elsewhere');
  });
});
