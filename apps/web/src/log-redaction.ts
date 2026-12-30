import { errorText, withoutQueryStrings } from '@relaygrid/observability';

const methods = ['error', 'warn', 'log', 'info'] as const;

/**
 * Next.js writes whole addresses to the console, when it cannot reach the API
 * for one, and the query of a sign-in link is its token (ADR 0009). This takes
 * query strings, and database values, out of everything written there.
 */
export function redactConsole(
  target: Pick<Console, (typeof methods)[number]> = console,
): void {
  for (const method of methods) {
    const write = target[method].bind(target);
    target[method] = (...args: unknown[]) =>
      write(
        ...args.map((value) => {
          if (value instanceof Error) return errorText(value);

          return typeof value === 'string' ? withoutQueryStrings(value) : value;
        }),
      );
  }
}
