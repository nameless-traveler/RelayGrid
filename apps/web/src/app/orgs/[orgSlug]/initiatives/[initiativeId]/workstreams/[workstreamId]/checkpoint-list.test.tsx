import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

import { CheckpointList } from './checkpoint-list';
import { DependencyList } from './checkpoints/[checkpointId]/dependency-list';

const checkpoint = {
  id: 'c1',
  title: 'Berth ready',
  status: 'completed',
  dueDate: '2027-03-01',
} as never;

const list = (items: never[], extra: object = {}) =>
  renderToStaticMarkup(
    <CheckpointList
      slug="acme"
      initiativeId="i1"
      workstreamId="w1"
      page={{ items, nextCursor: null }}
      canAdd={false}
      {...extra}
    />,
  );

describe('CheckpointList', () => {
  it('lists each checkpoint with its status and date, and links it', () => {
    const html = list([checkpoint], { canAdd: true });

    expect(html).toContain(
      'href="/orgs/acme/initiatives/i1/workstreams/w1/checkpoints/c1"',
    );
    expect(html).toContain('Completed, due 2027-03-01');
    expect(html).toContain('New checkpoint');
  });

  it('says when there are none, offers no way to add one, and pages', () => {
    expect(list([])).toContain('There are no checkpoints yet.');
    expect(list([])).not.toContain('New checkpoint');

    const later = list([], {
      cursor: 'a',
      page: { items: [], nextCursor: 'b c' },
    });

    expect(later).toContain('There are no more checkpoints.');
    expect(later).toContain('First page');
    expect(later).toContain('workstreams/w1?after=b%20c');
  });
});

describe('DependencyList', () => {
  const edge = (id: string, direction: string, title: string) =>
    ({
      id,
      direction,
      checkpoint: {
        id: `x${id}`,
        title,
        status: 'not_started',
        dueDate: null,
        initiativeId: 'i2',
        initiativeName: 'Yard rebuild',
        workstreamId: 'w2',
        workstreamName: 'Paving',
      },
    }) as never;
  const show = (items: never[], nextCursor: string | null, cursor?: string) =>
    renderToStaticMarkup(
      <DependencyList
        slug="acme"
        page={{ items, nextCursor }}
        cursor={cursor}
        firstHref="/here"
        nextHref={nextCursor === null ? undefined : `/here?${nextCursor}`}
      />,
    );

  it('groups blockers and blocked, and says where each one is', () => {
    const html = show(
      [edge('1', 'blocked_by', 'Survey'), edge('2', 'blocks', 'Open')],
      null,
    );

    expect(html).toContain('>Blocked by<');
    expect(html.indexOf('>Blocked by<')).toBeLessThan(html.indexOf('Survey'));
    expect(html.indexOf('>Blocks<')).toBeLessThan(html.indexOf('Open'));
    expect(html).toContain('Yard rebuild, Paving');
    expect(html).toContain(
      'href="/orgs/acme/initiatives/i2/workstreams/w2/checkpoints/x1"',
    );
  });

  it('shows no empty group, says when there is none, and pages', () => {
    expect(show([edge('2', 'blocks', 'Open')], null)).not.toContain(
      'Blocked by',
    );
    expect(show([], null)).toContain('There are no dependencies.');

    const later = show([], 'next', 'a');

    expect(later).toContain('There are no more dependencies.');
    expect(later).toContain('href="/here"');
    expect(later).toContain('href="/here?next"');
  });
});
