import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ReadinessSummary } from './readiness-summary';

const held = { id: 'c2', title: 'Testing', workstreamId: 'w2' };
const base = '/orgs/acme/initiatives/i1';

describe('ReadinessSummary', () => {
  it('links each reason to its record, and says which checkpoint is held back', () => {
    const html = renderToStaticMarkup(
      <ReadinessSummary
        slug="acme"
        initiativeId="i1"
        here="i1"
        readiness={{
          asOf: '2026-12-24',
          level: 'blocked',
          checkpoints: { blocked: 1, at_risk: 0, on_track: 0, closed: 0 },
          moreReasons: 3,
          reasons: [
            {
              code: 'check_failed',
              level: 'blocked',
              record: { type: 'readiness_check', id: 'k1', title: 'Login' },
              checkpoint: held,
            },
            {
              code: 'blocker_unfinished',
              level: 'blocked',
              record: { type: 'checkpoint', id: 'c9', title: 'Development' },
              checkpoint: held,
            },
            {
              code: 'checkpoint_overdue',
              level: 'at_risk',
              record: { type: 'checkpoint', id: 'c2', title: 'Testing' },
              checkpoint: held,
            },
            {
              code: 'decision_overdue',
              level: 'at_risk',
              record: { type: 'decision', id: 'd1', title: 'Which berth' },
              checkpoint: null,
            },
            {
              code: 'initiative_overdue',
              level: 'at_risk',
              record: { type: 'initiative', id: 'i1', title: 'Dock' },
              checkpoint: null,
            },
          ],
        }}
      />,
    );

    expect(html).toContain('<strong>Blocked</strong> as of 2026-12-24 (UTC)');
    expect(html).toContain(
      `href="${base}/workstreams/w2/checkpoints/c2/checks/k1"`,
    );
    // A blocker may be anywhere, so it is found by its id.
    expect(html).toContain('href="/orgs/acme/checkpoints/c9"');
    expect(html).toContain(`href="${base}/workstreams/w2/checkpoints/c2"`);
    expect(html).toContain(`href="${base}/decisions/d1"`);
    expect(html.match(/holds back/g)).toHaveLength(2);
    // The page's own record is not a link to itself.
    expect(html).toContain('past its due date: Dock</li>');
    expect(html).toContain('3 more are not listed.');
  });

  it('lists nothing when there is no reason, and names no checkpoint on its own page', () => {
    const html = renderToStaticMarkup(
      <ReadinessSummary
        slug="acme"
        initiativeId="i1"
        here="c2"
        readiness={{
          asOf: '2026-12-24',
          level: 'on_track',
          checks: { passed: 0, failed: 0, pending: 0 },
          reasons: [],
          moreReasons: 0,
        }}
      />,
    );

    expect(html).toContain('On track');
    expect(html).not.toContain('<ul');
    expect(html).not.toContain('not listed');
  });
});
