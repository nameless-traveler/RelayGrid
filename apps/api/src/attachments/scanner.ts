import { once } from 'node:events';
import { connect } from 'node:net';
import { text } from 'node:stream/consumers';

/** Says whether a file holds something known to be harmful. */
export interface VirusScanner {
  /** Rejects when it cannot tell: no answer, or one that is not a verdict. */
  scan(content: AsyncIterable<Uint8Array>): Promise<'clean' | 'infected'>;
}

export interface ClamAvOptions {
  readonly host: string;
  readonly port: number;
  /** For the whole scan, connecting included. */
  readonly timeoutMs?: number;
}

/** `INSTREAM`: chunks, each after its length, and a length of zero to end. */
async function* framed(content: AsyncIterable<Uint8Array>) {
  const length = (bytes: number) => {
    const header = Buffer.alloc(4);
    header.writeUInt32BE(bytes);

    return header;
  };

  yield Buffer.from('zINSTREAM\0');

  for await (const chunk of content) {
    // An empty chunk would end the file here, and the rest go unscanned.
    if (chunk.length === 0) continue;

    yield length(chunk.length);
    yield chunk;
  }

  yield length(0);
}

/**
 * Asks a ClamAV daemon over TCP. The file goes through chunk by chunk, so its
 * size does not decide how much memory this holds.
 */
export function createClamAvScanner({
  host,
  port,
  timeoutMs = 20_000,
}: ClamAvOptions): VirusScanner {
  return {
    async scan(content) {
      const socket = connect({ host, port });
      // Also for errors after the answer, which nothing else would hear.
      socket.on('error', () => {});
      const timer = setTimeout(
        () =>
          socket.destroy(
            new Error('The virus scanner did not answer in time.'),
          ),
        timeoutMs,
      );
      const reply = text(socket);
      // True when the whole file went out.
      const send = async () => {
        for await (const piece of framed(content)) {
          if (socket.destroyed || socket.writableEnded) return false;

          if (!socket.write(piece)) {
            await Promise.race([once(socket, 'drain'), reply]);
          }
        }

        return true;
      };

      try {
        const [answer, sent] = await Promise.all([reply, send()]);
        const verdict = answer.replace(/\0$/, '').trim();

        if (/^stream: .+ FOUND$/.test(verdict)) return 'infected';
        // "Clean" counts only for a file that was sent to the end.
        if (sent && verdict === 'stream: OK') return 'clean';

        throw new Error(`The virus scanner answered: ${verdict || 'nothing'}`);
      } finally {
        clearTimeout(timer);
        socket.destroy();
      }
    },
  };
}
