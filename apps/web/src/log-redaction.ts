import { withoutSecrets } from '@relaygrid/observability';

/**
 * Next.js writes a whole address to the console when it cannot reach the API,
 * and the query of a sign-in link is its token (ADR 0009). This takes query
 * strings out of everything written with `console.error`.
 */
export function redactConsoleErrors(
  target: Pick<Console, 'error'> = console,
): void {
  const write = target.error.bind(target);
  target.error = (...args: unknown[]) =>
    write(...args.map((value) => withoutSecrets(value)));
}
