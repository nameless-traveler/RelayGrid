/**
 * The rules for a new dependency edge (RG-006), as plain functions with no
 * database in them. An edge `{ from, to }` means "`from` blocks `to`": `to`
 * cannot be finished before `from` is. The database holds only what it can see
 * in one row (a pair is unique, an edge never joins a checkpoint to itself); a
 * cycle spans many rows, so it is found here, before the insert, by the
 * repository that calls this under a lock for the organization.
 */

/** Why a new edge is refused. Each is a name the API and the screens can map. */
export type DependencyProblem =
  'self_dependency' | 'duplicate_dependency' | 'would_create_cycle';

/** `from` blocks `to`. Both are checkpoint ids. */
export interface DependencyEdge {
  readonly from: string;
  readonly to: string;
}

/**
 * The first rule the proposed edge breaks, or null when it may be added. A
 * checkpoint that blocks itself is a `self_dependency`; an edge that already
 * exists is a `duplicate_dependency`; any other edge that would let a
 * checkpoint end up blocking itself through others (A blocks B, B blocks C,
 * and now C blocks A) would `would_create_cycle`.
 *
 * `edges` must hold every edge reachable from `proposed.to` (what it blocks,
 * and what that blocks, and so on) and the edge `proposed` itself if it
 * already exists. Passing every edge of the organization is always right;
 * passing just those is enough, because a cycle through the new edge needs a
 * path from `proposed.to` back to `proposed.from`, and a duplicate is the same
 * pair. The edges are not required to be acyclic, so bad data cannot make
 * this loop forever.
 */
export function findDependencyProblem(
  edges: Iterable<DependencyEdge>,
  proposed: DependencyEdge,
): DependencyProblem | null {
  if (proposed.from === proposed.to) {
    return 'self_dependency';
  }

  const blocks = new Map<string, string[]>();

  for (const edge of edges) {
    if (edge.from === proposed.from && edge.to === proposed.to) {
      return 'duplicate_dependency';
    }

    const targets = blocks.get(edge.from);

    if (targets) {
      targets.push(edge.to);
    } else {
      blocks.set(edge.from, [edge.to]);
    }
  }

  // Walk from what the new edge would block. Reaching the checkpoint that
  // would block it means the new edge closes a loop.
  const seen = new Set<string>([proposed.to]);
  const waiting = [proposed.to];

  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    for (const next of blocks.get(id) ?? []) {
      if (next === proposed.from) {
        return 'would_create_cycle';
      }

      if (!seen.has(next)) {
        seen.add(next);
        waiting.push(next);
      }
    }
  }

  return null;
}
