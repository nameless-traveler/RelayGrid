// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OwnerSelect } from './owner-select';

afterEach(cleanup);

const eve = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';
const gone = 'f0f0f0f0-0000-4000-8000-000000000000';
const members = [{ userId: eve, label: 'Eve (eve@example.com)' }];

function show(stored: string, value = stored, onChange = vi.fn()) {
  const selectRef = createRef<HTMLSelectElement>();

  render(
    <OwnerSelect
      value={value}
      stored={stored}
      members={members}
      error={undefined}
      selectRef={selectRef}
      onChange={onChange}
    />,
  );

  return { onChange, selectRef };
}

const options = () =>
  Array.from((screen.getByLabelText('Owner') as HTMLSelectElement).options).map(
    (option) => option.text,
  );

describe('OwnerSelect', () => {
  it('offers "No owner" and each member', () => {
    show('');

    expect(options()).toEqual(['No owner', 'Eve (eve@example.com)']);
  });

  it('adds a former member only when the stored owner is neither none nor a member', () => {
    cleanup();
    show(eve);
    expect(options()).toEqual(['No owner', 'Eve (eve@example.com)']);

    cleanup();
    show(gone);
    expect(options()).toEqual([
      'No owner',
      'Eve (eve@example.com)',
      'Former member (not active)',
    ]);
    expect((screen.getByLabelText('Owner') as HTMLSelectElement).value).toBe(
      gone,
    );
  });

  it('reports the chosen value, and hands its select to the ref', async () => {
    const { onChange, selectRef } = show('');

    await userEvent.setup().selectOptions(screen.getByLabelText('Owner'), eve);

    expect(onChange).toHaveBeenCalledWith(eve);
    expect(selectRef.current).toBe(screen.getByLabelText('Owner'));
  });

  it('shows a problem next to the select', () => {
    render(
      <OwnerSelect
        value=""
        stored=""
        members={members}
        error="Choose a current member of the organization."
        selectRef={createRef<HTMLSelectElement>()}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Owner').getAttribute('aria-invalid')).toBe(
      'true',
    );
  });
});
