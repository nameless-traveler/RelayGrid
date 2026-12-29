/**
 * Runs `pass` again and again, `milliseconds` after the last one ended, so that
 * passes never overlap. `pass` handles its own failures. Stopping waits for the
 * pass in hand.
 */
export function startLoop(
  pass: (stopped: () => boolean) => Promise<void>,
  milliseconds: number,
): { stop(): Promise<void> } {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running = Promise.resolve();

  const run = async () => {
    await pass(() => stopped);

    if (!stopped) {
      timer = setTimeout(() => {
        running = run();
      }, milliseconds);
    }
  };

  running = run();

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
