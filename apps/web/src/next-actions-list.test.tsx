import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { NextAction, NextActions } from './next-actions';
import { NextActionsList } from './next-actions-list';

const item = (more: Partial<NextAction>): NextAction => ({
  kind: 'checkpoint',
  id: 'c1',
  title: 'Gate',
  because: 'assigned_to_you',
  group: 'ready',
  dueDate: null,
  initiative: { id: 'i1', name: 'Launch' },
  checkpoint: { id: 'c1', title: 'Gate', workstreamId: 'w1' },
  reasons: [],
  moreReasons: 0,
  ...more,
});

const html = (items: NextAction[], moreItems = 0) => {
  const queue: NextActions = { asOf: '2026-05-10', items, moreItems };

  return renderToStaticMarkup(<NextActionsList slug="acme" queue={queue} />);
};

const base = '/orgs/acme/initiatives/i1';
const gate = `${base}/workstreams/w1/checkpoints/c1`;

describe('NextActionsList', () => {
  it('heads only the groups that have items, in the order of urgency', () => {
    const page = html([
      item({ id: 'a', group: 'waiting' }),
      item({ id: 'b', group: 'attention' }),
    ]);

    expect(page.indexOf('Needs attention')).toBeLessThan(
      page.indexOf('>Waiting<'),
    );
    expect(page).not.toContain('Due soon');
    expect(page).not.toContain('>Ready<');
  });

  it('links each kind to its record and says why it is there', () => {
    const page = html([
      item({ dueDate: '2026-05-11' }),
      item({
        kind: 'readiness_check',
        id: 'k1',
        title: 'Smoke',
        because: 'you_own_it',
        reasons: [
          {
            code: 'blocker_unfinished',
            level: 'blocked',
            record: { type: 'checkpoint', id: 'c0', title: 'Build' },
            checkpoint: { id: 'c1', title: 'Gate', workstreamId: 'w1' },
          },
        ],
        moreReasons: 2,
      }),
      item({
        kind: 'decision',
        id: 'd1',
        title: 'Carrier',
        because: 'you_own_it',
        checkpoint: null,
      }),
    ]);

    for (const text of [
      `href="${gate}">Gate</a>`,
      `href="${gate}/checks/k1">Smoke</a>`,
      `href="${base}/decisions/d1">Carrier</a>`,
      `, on <a class="rg-link" href="${gate}">Gate</a>`,
      'Checkpoint · assigned to you',
      'Readiness check · you own it',
      'Decision · you own it',
      'Due 2026-05-11',
      'No due date',
      'href="/orgs/acme/checkpoints/c0">Build</a>',
      'And 2 more reasons.',
    ]) {
      expect(page).toContain(text);
    }
  });

  it('says when there is nothing, and how many are left out', () => {
    expect(html([])).toContain(
      'Nothing is assigned to you or owned by you that is still open.',
    );
    expect(html([item({})], 4)).toContain(
      '4 more, less pressing, are not listed.',
    );
  });
});
