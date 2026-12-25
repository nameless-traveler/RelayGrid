import type { DeliveryMap, MapCheckpoint } from './delivery-map';

/**
 * Where the delivery map's pictures put things. Positions only: what is blocked,
 * and what waits for what, is the API's answer, and nothing here judges it.
 */

export const nodeWidth = 220;
export const nodeHeight = 64;
const columnGap = 48;
const rowGap = 16;

type Blocker = MapCheckpoint['blockers'][number];

export interface DiagramNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** Set when the node is one of the checkpoints shown. */
  readonly checkpoint?: MapCheckpoint;
  /** Set when it is drawn only because a checkpoint shown waits for it. */
  readonly blocker?: Blocker;
}

export interface Diagram {
  readonly nodes: readonly DiagramNode[];
  readonly edges: readonly { from: DiagramNode; to: DiagramNode }[];
  /** Checkpoints shown that no line reaches, so they are not drawn. */
  readonly unconnected: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The checkpoints shown and what they wait for, in columns: each one stands to
 * the right of everything it waits for. Within a column the map's order stays.
 */
export function layoutDiagram(shown: readonly MapCheckpoint[]): Diagram {
  const byId = new Map(shown.map((checkpoint) => [checkpoint.id, checkpoint]));
  const outside = new Map<string, Blocker>();
  const connected = new Set<string>();

  for (const checkpoint of shown) {
    for (const blocker of checkpoint.blockers) {
      connected.add(checkpoint.id);
      connected.add(blocker.id);
      if (!byId.has(blocker.id)) outside.set(blocker.id, blocker);
    }
  }

  const depths = new Map<string, number>();
  const depthOf = (id: string): number => {
    const known = depths.get(id);

    if (known !== undefined) return known;

    // Dependencies are acyclic; this only keeps a mistake from looping.
    depths.set(id, 0);
    const depth = Math.max(
      0,
      ...(byId.get(id)?.blockers ?? []).map(
        (blocker) => depthOf(blocker.id) + 1,
      ),
    );
    depths.set(id, depth);

    return depth;
  };

  const rows: number[] = [];
  const nodes = new Map<string, DiagramNode>();

  for (const id of [...byId.keys(), ...outside.keys()]) {
    if (!connected.has(id)) continue;

    const column = depthOf(id);
    const row = rows[column] ?? 0;
    rows[column] = row + 1;
    const checkpoint = byId.get(id);
    const blocker = outside.get(id);
    nodes.set(id, {
      id,
      x: column * (nodeWidth + columnGap),
      y: row * (nodeHeight + rowGap),
      ...(checkpoint === undefined ? {} : { checkpoint }),
      ...(blocker === undefined ? {} : { blocker }),
    });
  }

  const edges = shown.flatMap((checkpoint) =>
    checkpoint.blockers.map((blocker) => ({
      from: nodes.get(blocker.id)!,
      to: nodes.get(checkpoint.id)!,
    })),
  );
  const tallest = Math.max(0, ...rows);

  return {
    nodes: [...nodes.values()],
    edges,
    unconnected: shown.filter(({ id }) => !connected.has(id)).length,
    width: Math.max(0, rows.length * (nodeWidth + columnGap) - columnGap),
    height: Math.max(0, tallest * (nodeHeight + rowGap) - rowGap),
  };
}

export const timelineLabelWidth = 260;
export const timelineAxisWidth = 640;
export const timelineRowHeight = 48;
export const timelineHeadHeight = 64;

export interface Timeline {
  /** By due date, those without one last; otherwise the map's order. */
  readonly rows: readonly {
    checkpoint: MapCheckpoint;
    y: number;
    /** Absent when there is no due date. */
    x?: number;
  }[];
  readonly start: string;
  readonly end: string;
  readonly today: number;
  /** Where the initiative is due, when it has a date. */
  readonly initiativeDue?: number;
  readonly width: number;
  readonly height: number;
}

const day = 86_400_000;
/** Room at each end of the axis, so a mark and its date are not cut off. */
const inset = 16;

export function layoutTimeline(
  shown: readonly MapCheckpoint[],
  { asOf, initiative }: Pick<DeliveryMap, 'asOf' | 'initiative'>,
): Timeline {
  const dates = [
    asOf,
    initiative.dueDate,
    ...shown.map(({ dueDate }) => dueDate),
  ]
    .filter((date) => date !== null)
    .sort();
  const start = dates[0]!;
  const end = dates[dates.length - 1]!;
  const from = Date.parse(start);
  // One day at least, so that a single date still has a place.
  const span = Math.max(day, Date.parse(end) - from);
  const at = (date: string) =>
    timelineLabelWidth +
    inset +
    Math.round(
      ((Date.parse(date) - from) / span) * (timelineAxisWidth - 2 * inset),
    );
  const last = '9999-99-99';
  const rows = [...shown]
    .sort((a, b) => (a.dueDate ?? last).localeCompare(b.dueDate ?? last))
    .map((checkpoint, index) => ({
      checkpoint,
      y: timelineHeadHeight + index * timelineRowHeight,
      ...(checkpoint.dueDate === null ? {} : { x: at(checkpoint.dueDate) }),
    }));

  return {
    rows,
    start,
    end,
    today: at(asOf),
    ...(initiative.dueDate === null
      ? {}
      : { initiativeDue: at(initiative.dueDate) }),
    width: timelineLabelWidth + timelineAxisWidth,
    height: timelineHeadHeight + rows.length * timelineRowHeight,
  };
}
