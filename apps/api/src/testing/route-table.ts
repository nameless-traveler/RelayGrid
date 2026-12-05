/**
 * Rebuilds full paths from Fastify's route tree, where each child line holds
 * only the part after its parent's path:
 *
 *   ├── /v1/orgs (GET, POST)
 *   │   └── /:orgSlug (GET)
 *
 * Only lines that list methods are routes; the others are just prefixes.
 */
export function pathsInRouteTable(printout: string): string[] {
  const segments: string[] = [];
  const paths: string[] = [];

  for (const line of printout.split('\n')) {
    const match = /^((?:│ {3}| {4})*)[├└]── (\S+)( \(.*\))?\s*$/.exec(line);

    if (!match) {
      continue;
    }

    const depth = match[1]!.length / 4;

    segments.length = depth;
    segments[depth] = match[2]!;

    if (match[3]) {
      paths.push(segments.join(''));
    }
  }

  return paths;
}
