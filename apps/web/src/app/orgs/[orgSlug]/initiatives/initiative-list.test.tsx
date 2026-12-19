// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { InitiativeList, ownerText } from './initiative-list';

afterEach(cleanup);

const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const someoneElse = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';

function initiative(fields: Record<string, unknown>) {
  return {
    id: crypto.randomUUID(),
    name: 'Dock upgrade',
    status: 'planned',
    startDate: null,
    dueDate: null,
    ownerUserId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...fields,
  } as never;
}

function show(
  items: unknown[],
  nextCursor: string | null = null,
  cursor?: string,
  ownerNames?: Record<string, string>,
) {
  return render(
    <InitiativeList
      slug="acme"
      userId={me}
      page={{ items: items as never[], nextCursor }}
      cursor={cursor}
      ownerNames={ownerNames}
    />,
  );
}

function row(name: string) {
  return screen.getByText(name).closest('li') as HTMLElement;
}

describe('InitiativeList', () => {
  it('shows each initiative with its status and dates in a list', () => {
    show([
      initiative({
        name: 'Both',
        status: 'active',
        startDate: '2026-01-05',
        dueDate: '2026-02-01',
      }),
      initiative({
        name: 'Start only',
        status: 'on_hold',
        startDate: '2026-03-01',
      }),
      initiative({
        name: 'Due only',
        status: 'completed',
        dueDate: '2026-04-01',
      }),
      initiative({ name: 'Neither', status: 'cancelled' }),
    ]);

    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(row('Both').textContent).toContain(
      'Active · Starts 2026-01-05 · Due 2026-02-01',
    );
    expect(row('Start only').textContent).toContain(
      'On hold · Starts 2026-03-01',
    );
    expect(row('Start only').textContent).not.toContain('Due');
    expect(row('Due only').textContent).toContain('Completed · Due 2026-04-01');
    expect(row('Due only').textContent).not.toContain('Starts');
    expect(row('Neither').textContent).toContain('Cancelled · No dates set');
    expect(row('Both').querySelectorAll('time')).toHaveLength(2);
    expect(row('Both').querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-01-05',
    );
  });

  it('says "Owned by you" only on the visitor’s own initiative, and shows no other owner', () => {
    show([
      initiative({ name: 'Mine', ownerUserId: me }),
      initiative({ name: 'Theirs', ownerUserId: someoneElse }),
      initiative({ name: 'Nobody’s', ownerUserId: null }),
    ]);

    expect(row('Mine').textContent).toContain('Owned by you');
    expect(row('Theirs').textContent).not.toContain('Owned');
    expect(row('Nobody’s').textContent).not.toContain('Owned');
    expect(document.body.textContent).not.toContain(someoneElse);
  });

  it('links each name to the initiative’s own page, with the id encoded', () => {
    show([
      initiative({ id: 'i1', name: 'Dock upgrade' }),
      initiative({ id: 'a/b', name: 'Yard rebuild' }),
    ]);

    expect(
      screen.getByRole('link', { name: 'Dock upgrade' }).getAttribute('href'),
    ).toBe('/orgs/acme/initiatives/i1');
    expect(
      screen.getByRole('link', { name: 'Yard rebuild' }).getAttribute('href'),
    ).toBe('/orgs/acme/initiatives/a%2Fb');
  });

  it('names another owner when it is given names, and "Former member" when the name is not among them', () => {
    show(
      [
        initiative({ name: 'Mine', ownerUserId: me }),
        initiative({ name: 'Theirs', ownerUserId: someoneElse }),
        initiative({
          name: 'Gone',
          ownerUserId: 'f0f0f0f0-0000-4000-8000-000000000000',
        }),
        initiative({ name: 'Nobody’s', ownerUserId: null }),
      ],
      null,
      undefined,
      { [me]: 'Me', [someoneElse]: 'Eve' },
    );

    expect(row('Mine').textContent).toContain('Owned by you');
    expect(row('Mine').textContent).not.toContain('Owner: Me');
    expect(row('Theirs').textContent).toContain('Owner: Eve');
    expect(row('Gone').textContent).toContain('Owner: Former member');
    expect(row('Nobody’s').textContent).not.toContain('Owner');
  });

  it('says so when there is nothing to list, and has no page links when it all fits', () => {
    show([]);

    expect(screen.getByText('There are no initiatives yet.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('links to the next page with its cursor, and not back to the first, on the first page', () => {
    show([initiative({})], 'cur+sor');

    const nav = screen.getByRole('navigation', {
      name: 'Pages of initiatives',
    });

    expect(
      within(nav).getByRole('link', { name: 'Next page' }).getAttribute('href'),
    ).toBe('/orgs/acme/initiatives?after=cur%2Bsor');
    expect(within(nav).queryByRole('link', { name: 'First page' })).toBeNull();
  });

  it('links back to the first page from a later one, and to the next only when there is one', () => {
    const { unmount } = show([initiative({})], null, 'cur');

    expect(
      screen.getByRole('link', { name: 'First page' }).getAttribute('href'),
    ).toBe('/orgs/acme/initiatives');
    expect(screen.queryByRole('link', { name: 'Next page' })).toBeNull();

    unmount();
    show([initiative({})], 'more', 'cur');

    expect(screen.getByRole('link', { name: 'First page' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Next page' })).toBeTruthy();
  });

  it('says there is nothing more on an empty page past the end, and still leads back', () => {
    show([], null, 'cur');

    expect(screen.getByText('There are no more initiatives.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'First page' })).toBeTruthy();
  });
});

describe('ownerText', () => {
  it('is nothing without an owner, and "Owned by you" for the visitor, names or not', () => {
    expect(ownerText(null, me, { [me]: 'Me' })).toBeNull();
    expect(ownerText(me, me, undefined)).toBe(' · Owned by you');
    expect(ownerText(me, me, { [me]: 'Me' })).toBe(' · Owned by you');
  });

  it('is nothing for another owner unless names were given', () => {
    expect(ownerText(someoneElse, me, undefined)).toBeNull();
    expect(ownerText(someoneElse, me, { [someoneElse]: 'Eve' })).toBe(
      ' · Owner: Eve',
    );
    expect(ownerText(someoneElse, me, {})).toBe(' · Owner: Former member');
  });
});
