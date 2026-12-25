import { describe, expect, it } from 'vitest';

import type { MapCheckpoint } from './delivery-map';
import {
  layoutDiagram,
  layoutTimeline,
  nodeHeight,
  nodeWidth,
  timelineRowHeight,
} from './map-layout';

const blocker = (id: string) => ({
  id,
  title: id,
  status: 'in_progress' as const,
  workstreamId: 'w1',
  initiativeId: 'i1',
});
const checkpoint = (
  id: string,
  blockers: string[] = [],
  dueDate: string | null = null,
): MapCheckpoint => ({
  id,
  title: id,
  workstreamId: 'w1',
  status: 'not_started',
  dueDate,
  completedAt: null,
  level: 'on_track',
  checks: { passed: 0, failed: 0, pending: 0 },
  assigneeUserIds: [],
  blockers: blockers.map(blocker),
  moreBlockers: 0,
});

describe('layoutDiagram', () => {
  it('stands each checkpoint to the right of everything it waits for', () => {
    // The map lists the most blocked first, which is often the furthest right.
    const { nodes, edges, width, height } = layoutDiagram([
      checkpoint('last', ['middle', 'first']),
      checkpoint('middle', ['first']),
      checkpoint('first'),
    ]);
    const at = Object.fromEntries(nodes.map((node) => [node.id, node]));

    expect(at['first']!.x).toBe(0);
    expect(at['middle']!.x).toBeGreaterThan(nodeWidth);
    expect(at['last']!.x).toBe(2 * at['middle']!.x);
    expect(edges.map(({ from, to }) => `${from.id}>${to.id}`)).toEqual([
      'middle>last',
      'first>last',
      'first>middle',
    ]);
    expect(width).toBe(at['last']!.x + nodeWidth);
    expect(height).toBe(nodeHeight);
  });

  it('draws a blocker that is not shown, and counts what no line reaches', () => {
    const { nodes, unconnected } = layoutDiagram([
      checkpoint('waits', ['hidden']),
      checkpoint('also', ['hidden']),
      checkpoint('alone'),
    ]);

    expect(nodes.map(({ id }) => id)).toEqual(['waits', 'also', 'hidden']);
    expect(nodes.find(({ id }) => id === 'hidden')).toMatchObject({
      x: 0,
      blocker: blocker('hidden'),
    });
    expect(nodes[1]!.y).toBeGreaterThan(nodes[0]!.y);
    expect(unconnected).toBe(1);
  });

  it('is empty when nothing waits for anything', () => {
    expect(layoutDiagram([checkpoint('alone')])).toEqual({
      nodes: [],
      edges: [],
      unconnected: 1,
      width: 0,
      height: 0,
    });
  });
});

describe('layoutTimeline', () => {
  const map = {
    asOf: '2026-01-11',
    initiative: {
      id: 'i1',
      name: 'Launch',
      status: 'active' as const,
      dueDate: '2026-01-31',
    },
  };

  it('orders by due date, without one last, and places dates in proportion', () => {
    const { rows, start, end, today, initiativeDue } = layoutTimeline(
      [
        checkpoint('undated'),
        checkpoint('later', [], '2026-01-21'),
        checkpoint('sooner', [], '2026-01-01'),
      ],
      map,
    );
    const [sooner, later, undated] = rows;

    expect(rows.map((row) => row.checkpoint.id)).toEqual([
      'sooner',
      'later',
      'undated',
    ]);
    expect([start, end]).toEqual(['2026-01-01', '2026-01-31']);
    // Ten days either side of today, give or take a pixel of rounding.
    expect(today - sooner!.x!).toBeCloseTo(later!.x! - today, -1);
    expect(initiativeDue! - later!.x!).toBeCloseTo(today - sooner!.x!, -1);
    expect(undated!.x).toBeUndefined();
    expect(later!.y - sooner!.y).toBe(timelineRowHeight);
  });

  it('places a single date without dividing by nothing', () => {
    const { today, initiativeDue } = layoutTimeline([], {
      ...map,
      initiative: { ...map.initiative, dueDate: null },
    });

    expect(Number.isFinite(today)).toBe(true);
    expect(initiativeDue).toBeUndefined();
  });
});
