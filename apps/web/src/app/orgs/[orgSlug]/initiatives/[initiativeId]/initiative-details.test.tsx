// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { InitiativeDetails } from './initiative-details';

afterEach(cleanup);

const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const someoneElse = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';

function show(fields: Record<string, unknown>) {
  return render(
    <InitiativeDetails
      userId={me}
      initiative={
        {
          id: 'i1',
          name: 'Dock upgrade',
          status: 'on_hold',
          startDate: '2026-01-05',
          dueDate: '2026-02-01',
          ownerUserId: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          ...fields,
        } as never
      }
    />,
  );
}

describe('InitiativeDetails', () => {
  it('lists the status and the dates as terms and values', () => {
    show({});

    expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual(
      ['Status', 'Start date', 'Due date'],
    );
    expect(
      screen.getAllByRole('definition').map((value) => value.textContent),
    ).toEqual(['On hold', '2026-01-05', '2026-02-01']);
    expect(document.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-01-05',
    );
  });

  it('says a date is not set instead of leaving it blank', () => {
    show({ startDate: null, dueDate: null });

    expect(
      screen.getAllByRole('definition').map((value) => value.textContent),
    ).toEqual(['On hold', 'Not set', 'Not set']);
    expect(document.querySelector('time')).toBeNull();
  });

  it('shows the owner only as "You" when it is the visitor', () => {
    show({ ownerUserId: me });

    expect(screen.getByText('Owner')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
  });

  it('shows no owner row for anyone else, nor the id, whoever it is', () => {
    const { container } = show({ ownerUserId: someoneElse });

    expect(screen.queryByText('Owner')).toBeNull();
    expect(container.textContent).not.toContain(someoneElse);
  });

  it('shows no owner row when there is none', () => {
    show({ ownerUserId: null });

    expect(screen.queryByText('Owner')).toBeNull();
  });
});
