import { describe, expect, it } from 'vitest';

import {
  findDependencyProblem,
  type DependencyEdge,
} from './dependency-rules.js';

/** `edges('a>b', 'b>c')` is a blocks b and b blocks c. */
function edges(...pairs: string[]): DependencyEdge[] {
  return pairs.map((pair) => {
    const [from, to] = pair.split('>') as [string, string];

    return { from, to };
  });
}

function problem(existing: string[], proposed: string) {
  return findDependencyProblem(edges(...existing), edges(proposed)[0]!);
}

describe('findDependencyProblem', () => {
  it('accepts the first edge of an empty graph', () => {
    expect(problem([], 'a>b')).toBeNull();
  });

  it('refuses a checkpoint that blocks itself, whatever else exists', () => {
    expect(problem([], 'a>a')).toBe('self_dependency');
    expect(problem(['a>b', 'b>a'], 'a>a')).toBe('self_dependency');
  });

  it('refuses an edge that already exists, but not the same ids the other way round', () => {
    expect(problem(['a>b'], 'a>b')).toBe('duplicate_dependency');
    expect(problem(['x>y', 'a>b', 'b>c'], 'a>b')).toBe('duplicate_dependency');
  });

  it('calls the reverse of an existing edge a cycle, not a duplicate', () => {
    expect(problem(['a>b'], 'b>a')).toBe('would_create_cycle');
  });

  it('finds a cycle of three, and a long one, however the edges are ordered', () => {
    expect(problem(['a>b', 'b>c'], 'c>a')).toBe('would_create_cycle');
    expect(problem(['b>c', 'a>b'], 'c>a')).toBe('would_create_cycle');

    const chain = Array.from({ length: 200 }, (_, i) => `n${i}>n${i + 1}`);

    expect(problem(chain, 'n200>n0')).toBe('would_create_cycle');
    expect(problem(chain, 'n0>n200')).toBeNull();
    expect(problem([...chain].reverse(), 'n200>n100')).toBe(
      'would_create_cycle',
    );
  });

  it('finds a cycle that closes inside a branch of the graph', () => {
    // a blocks b and x; b blocks c; c blocks d; d would block b.
    expect(problem(['a>b', 'a>x', 'b>c', 'c>d'], 'd>b')).toBe(
      'would_create_cycle',
    );
  });

  it('follows every checkpoint that one checkpoint blocks, not only the first', () => {
    // a blocks x, b, and y; only the path through b leads back to c.
    expect(problem(['a>x', 'a>b', 'a>y', 'b>c'], 'c>a')).toBe(
      'would_create_cycle',
    );
    expect(problem(['b>c', 'a>y', 'a>b', 'a>x'], 'c>a')).toBe(
      'would_create_cycle',
    );
  });

  it('accepts one checkpoint blocking several, several blocking one, and a diamond', () => {
    expect(problem(['a>b'], 'a>c')).toBeNull();
    expect(problem(['a>c'], 'b>c')).toBeNull();
    // a blocks b and c, b blocks d, and now c blocks d as well.
    expect(problem(['a>b', 'a>c', 'b>d'], 'c>d')).toBeNull();
    // The shortcut a>d beside the path a>b>d is not a cycle either.
    expect(problem(['a>b', 'b>d'], 'a>d')).toBeNull();
  });

  it('accepts an edge between unrelated parts of the graph', () => {
    expect(problem(['a>b', 'b>c', 'x>y'], 'y>z')).toBeNull();
    expect(problem(['a>b', 'b>c', 'x>y'], 'c>x')).toBeNull();
  });

  it('does not mistake a path that runs the other way for a cycle', () => {
    // b is downstream of a, so adding a>c, with c blocking nothing, is fine,
    // and so is c>a: c would block a, which blocks b.
    expect(problem(['a>b'], 'c>a')).toBeNull();
    expect(problem(['a>b'], 'b>c')).toBeNull();
  });

  it('stops on a graph that already has a cycle, instead of looping', () => {
    // The database cannot see a cycle, so bad data must not hang the check.
    expect(problem(['a>b', 'b>c', 'c>b'], 'x>a')).toBeNull();
    expect(problem(['a>b', 'b>c', 'c>b'], 'c>a')).toBe('would_create_cycle');
  });

  it('reads any iterable once and does not change what it is given', () => {
    const given = edges('a>b', 'b>c');
    const copy = [...given];
    const once = (function* () {
      yield* given;
    })();

    expect(findDependencyProblem(once, { from: 'c', to: 'a' })).toBe(
      'would_create_cycle',
    );
    expect(given).toEqual(copy);
  });
});
