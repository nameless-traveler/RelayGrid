import type { Readable } from 'node:stream';

import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  S3Client,
} from '@aws-sdk/client-s3';

/** The uploaded files, as far as a scan needs them. */
export interface UploadStore {
  /** The object's bytes, or null when there is none. Destroy it when done. */
  read(key: string): Promise<Readable | null>;
  remove(key: string): Promise<void>;
  close(): void;
}

export interface UploadStoreOptions {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export function createUploadStore({
  endpoint,
  region,
  bucket,
  accessKeyId,
  secretAccessKey,
}: UploadStoreOptions): UploadStore {
  const client = new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
    // A store that stops answering fails the scan, which is tried again.
    requestHandler: { connectionTimeout: 3000, requestTimeout: 10_000 },
  });

  return {
    async read(key) {
      try {
        const { Body } = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key }),
        );

        // In Node the body of a response is a stream.
        return Body as Readable;
      } catch (error) {
        if (error instanceof NoSuchKey) return null;

        throw error;
      }
    },

    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },

    close() {
      client.destroy();
    },
  };
}
