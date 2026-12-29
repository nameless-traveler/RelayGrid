import { Readable } from 'node:stream';

import type { ObjectStorage, StoredObject } from '../attachments/storage.js';

/**
 * Object storage held in memory, for tests of everything but storage itself:
 * whatever an upload address was signed for counts as having arrived.
 */
export function createFakeStorage(): ObjectStorage {
  const signed = new Map<string, StoredObject>();
  const address = (key: string) => `http://storage.test/${key}`;

  return {
    uploadUrl(key, file) {
      signed.set(key, {
        sizeBytes: file.sizeBytes,
        contentType: file.contentType,
      });

      return Promise.resolve(address(key));
    },
    keep(from) {
      return Promise.resolve(signed.get(from) ?? null);
    },
    read() {
      return Promise.resolve(Readable.from([Buffer.from('fake')]));
    },
    downloadUrl(key) {
      return Promise.resolve(address(key));
    },
    remove() {
      return Promise.resolve();
    },
  };
}
