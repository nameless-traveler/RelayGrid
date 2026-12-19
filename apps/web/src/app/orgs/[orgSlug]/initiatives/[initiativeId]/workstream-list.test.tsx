// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { WorkstreamList } from './workstream-list';

afterEach(cleanup);

const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const eve = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';

const ws = (id: string, name: string, ownerUserId: string | null) => ({
  id,
  initiativeId: 'i1',
  name,
  ownerUserId,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

function show(
  items: ReturnType<typeof ws>[],
  options: {
    nextCursor?: string | null;
    cursor?: string;
    ownerNames?: Record<string, string>;
    canAdd?: boolean;
  } = {},
) {
  return render(
    <WorkstreamList
      slug="acme"
      initiativeId="i1"
      userId={me}
      page={{ items, nextCursor: options.nextCursor ?? null }}
      cursor={options.cursor}
      ownerNames={options.ownerNames}
      canAdd={options.canAdd ?? false}
    />,
  );
}

describe('WorkstreamList', () => {
  it('is a section headed Workstreams, with each name a link to its page', () => {
    show([ws('w1', 'Customs', null), ws('w/2', 'Yard', null)]);

    expect(screen.getByRole('region', { name: 'Workstreams' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Workstreams',
    );
    expect(
      screen.getByRole('link', { name: 'Customs' }).getAttribute('href'),
    ).toBe('/orgs/acme/initiatives/i1/workstreams/w1');
    expect(
      screen.getByRole('link', { name: 'Yard' }).getAttribute('href'),
    ).toBe('/orgs/acme/initiatives/i1/workstreams/w%2F2');
  });

  it('says so when there are none, and on a page past the end', () => {
    show([]);
    expect(screen.getByText('There are no workstreams yet.')).toBeTruthy();

    cleanup();
    show([], { cursor: 'c' });
    expect(screen.getByText('There are no more workstreams.')).toBeTruthy();
  });

  it('offers the link to add one only when told it may', () => {
    show([], { canAdd: true });
    expect(
      screen.getByRole('link', { name: 'New workstream' }).getAttribute('href'),
    ).toBe('/orgs/acme/initiatives/i1/workstreams/new');

    cleanup();
    show([], { canAdd: false });
    expect(screen.queryByRole('link', { name: 'New workstream' })).toBeNull();
  });

  it('says "Owned by you" for the visitor’s own, and names others only when given names', () => {
    const items = [
      ws('w1', 'Mine', me),
      ws('w2', 'Theirs', eve),
      ws('w3', 'Gone', 'f0f0f0f0-0000-4000-8000-000000000000'),
      ws('w4', 'Nobody’s', null),
    ];

    show(items);
    expect(screen.getByText('Owned by you')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Owner:');

    cleanup();
    show(items, { ownerNames: { [me]: 'Me', [eve]: 'Eve' } });
    expect(screen.getByText('Owner: Eve')).toBeTruthy();
    expect(screen.getByText('Owner: Former member')).toBeTruthy();
    expect(screen.getByText('Owned by you')).toBeTruthy();
    expect(screen.getAllByText(/Owner/)).toHaveLength(2);
  });

  it('pages: Next page after the first, First page and no Next on the last', () => {
    show([ws('w1', 'Customs', null)], { nextCursor: 'n+1' });
    expect(
      screen.getByRole('link', { name: 'Next page' }).getAttribute('href'),
    ).toBe('/orgs/acme/initiatives/i1?after=n%2B1');
    expect(screen.queryByRole('link', { name: 'First page' })).toBeNull();
    expect(
      screen.getByRole('navigation', { name: 'Pages of workstreams' }),
    ).toBeTruthy();

    cleanup();
    show([ws('w1', 'Customs', null)], { cursor: 'n+1' });
    expect(
      screen.getByRole('link', { name: 'First page' }).getAttribute('href'),
    ).toBe('/orgs/acme/initiatives/i1');
    expect(screen.queryByRole('link', { name: 'Next page' })).toBeNull();
  });

  it('has no page links on a single page', () => {
    show([ws('w1', 'Customs', null)]);

    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
