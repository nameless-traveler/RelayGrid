import { createServer, type AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, describe, expect, it } from 'vitest';

import {
  eicar,
  startFakeClamd,
  type FakeClamd,
} from '../testing/fake-clamd.js';

import { createClamAvScanner } from './scanner.js';

const file = (...chunks: (string | Buffer)[]) =>
  Readable.from(chunks.map((chunk) => Buffer.from(chunk)));

describe('the ClamAV scanner', () => {
  let clamd: FakeClamd | undefined;

  const scanner = async (
    options: Parameters<typeof startFakeClamd>[0] = {},
    timeoutMs?: number,
  ) => {
    clamd = await startFakeClamd(options);

    return createClamAvScanner({
      host: '127.0.0.1',
      port: clamd.port,
      ...(timeoutMs && { timeoutMs }),
    });
  };

  afterEach(async () => {
    await clamd?.close();
    clamd = undefined;
  });

  it('sends the whole file and believes a clean answer', async () => {
    const large = Buffer.alloc(3 * 1024 * 1024, 'a');
    const { scan } = await scanner();

    await expect(scan(file('one ', large, '', ' two'))).resolves.toBe('clean');
    const whole = Buffer.concat([
      Buffer.from('one '),
      large,
      Buffer.from(' two'),
    ]);
    // Not `toEqual`, which takes seconds to compare this many bytes.
    expect(clamd!.scanned.map((got) => got.equals(whole))).toEqual([true]);
  });

  it('calls a file infected when the scanner finds something', async () => {
    const { scan } = await scanner();

    expect(eicar).toHaveLength(68);
    await expect(scan(file(eicar))).resolves.toBe('infected');
  });

  it.each([
    'INSTREAM size limit exceeded. ERROR\0',
    'stream: OK but not really\0',
    '',
  ])('takes no verdict from the answer %j', async (reply) => {
    const { scan } = await scanner({ answer: () => reply });

    await expect(scan(file('x'))).rejects.toThrow('virus scanner answered');
  });

  it('takes no clean answer before the whole file is sent', async () => {
    const hasty = createServer((socket) => socket.end('stream: OK\0'));
    await new Promise<void>((done) => hasty.listen(0, '127.0.0.1', done));
    const { port } = hasty.address() as AddressInfo;
    const slow = Readable.from(
      (async function* () {
        yield Buffer.from('a');
        await delay(100);
        yield Buffer.from('b');
      })(),
    );

    try {
      const { scan } = createClamAvScanner({ host: '127.0.0.1', port });

      await expect(scan(slow)).rejects.toThrow();
    } finally {
      hasty.close();
    }
  });

  it('gives up on a scanner that says nothing', async () => {
    const { scan } = await scanner({ answer: () => undefined }, 200);

    await expect(scan(file('x'))).rejects.toThrow('did not answer in time');
  });

  it('gives up when there is no scanner to connect to', async () => {
    const { scan } = await scanner();
    await clamd!.close();

    await expect(scan(file('x'))).rejects.toThrow('ECONNREFUSED');
  });

  it('fails when the file cannot be read to the end', async () => {
    const { scan } = await scanner();
    const broken = Readable.from(
      (async function* () {
        yield Buffer.from('a');
        throw new Error('storage went away');
      })(),
    );

    await expect(scan(broken)).rejects.toThrow('storage went away');
  });
});
