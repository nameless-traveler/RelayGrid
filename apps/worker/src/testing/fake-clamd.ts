import { createServer, type AddressInfo, type Socket } from 'node:net';
import { fileURLToPath } from 'node:url';

/**
 * A stand-in for ClamAV in tests: it speaks `INSTREAM` and calls a file
 * infected when it holds the EICAR test string. Real ClamAV needs over 1 GB of
 * memory and a signature download.
 *
 * Run it for the browser flow test: `node dist/testing/fake-clamd.js [port]`.
 */

/** Split, so that no scanner takes this source file for the test file. */
export const eicar = [
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$',
  'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
].join('');

const verdict = (file: Buffer) =>
  file.includes(eicar) ? 'stream: Eicar-Signature FOUND\0' : 'stream: OK\0';

export interface FakeClamd {
  readonly port: number;
  /** Each file as it arrived, in order. */
  readonly scanned: Buffer[];
  close(): Promise<void>;
}

export async function startFakeClamd({
  port = 0,
  answer = verdict,
}: {
  port?: number;
  /** What to say about a file; undefined says nothing. */
  answer?: (file: Buffer) => string | undefined;
} = {}): Promise<FakeClamd> {
  const scanned: Buffer[] = [];
  const open = new Set<Socket>();
  const command = 'zINSTREAM\0';

  const server = createServer((socket) => {
    let received = Buffer.alloc(0);
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => {});
    socket.on('data', (data) => {
      received = Buffer.concat([received, data]);

      if (received.length < command.length) return;

      if (received.toString('latin1', 0, command.length) !== command) {
        socket.end('UNKNOWN COMMAND\0');
        return;
      }

      const chunks: Buffer[] = [];
      let at = command.length;

      while (received.length >= at + 4) {
        const length = received.readUInt32BE(at);
        at += 4;

        if (length === 0) {
          const file = Buffer.concat(chunks);
          scanned.push(file);
          const reply = answer(file);

          if (reply !== undefined) socket.end(reply);
          return;
        }

        chunks.push(received.subarray(at, at + length));
        at += length;
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  return {
    port: (server.address() as AddressInfo).port,
    scanned,
    close: () =>
      new Promise((resolve) => {
        for (const socket of open) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port } = await startFakeClamd({
    port: Number(process.argv[2] ?? 3310),
  });
  console.log(`Stand-in virus scanner on 127.0.0.1:${port}`);
}
