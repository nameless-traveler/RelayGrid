import type { Readable } from 'node:stream';

import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface StoredObject {
  readonly sizeBytes: number;
  readonly contentType: string;
}

/**
 * Where the files are. The API only signs addresses: the bytes go between the
 * browser and the store, never through this process.
 */
export interface ObjectStorage {
  /** An address that accepts one `PUT` of exactly this type and size. */
  uploadUrl(key: string, file: StoredObject, seconds: number): Promise<string>;
  /**
   * Copies an upload to a key that no upload address can write, and says what
   * arrived. Null when nothing did. Only the given type is kept: any other
   * header the uploader sent, such as `Content-Encoding`, is dropped.
   */
  keep(
    from: string,
    to: string,
    contentType: string,
  ): Promise<StoredObject | null>;
  /** The object's bytes. Destroy the stream when done with it. */
  read(key: string): Promise<Readable>;
  /** An address that downloads the object under this file name. */
  downloadUrl(key: string, fileName: string, seconds: number): Promise<string>;
  remove(key: string): Promise<void>;
}

export interface S3StorageOptions {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

/** `filename*` carries the name as it is; `filename` is for old clients. */
function asAttachment(fileName: string): string {
  const plain = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

export function createS3Storage({
  endpoint,
  region,
  bucket,
  accessKeyId,
  secretAccessKey,
}: S3StorageOptions): ObjectStorage & {
  /**
   * Creates the bucket unless it is there, sets how uploads expire, and lets
   * pages of `webOrigin` upload straight to it.
   */
  createBucket(webOrigin: string): Promise<void>;
  close(): void;
} {
  const client = new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
    // Or a signed upload demands a checksum of a file nobody has seen yet.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    // A store that stops answering fails the request instead of holding it.
    requestHandler: { connectionTimeout: 3000, requestTimeout: 10_000 },
  });

  return {
    uploadUrl(key, { contentType, sizeBytes }, seconds) {
      return getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          ContentType: contentType,
          ContentLength: sizeBytes,
        }),
        {
          expiresIn: seconds,
          // Signed, so the store refuses another type or size.
          signableHeaders: new Set(['content-type', 'content-length']),
        },
      );
    },

    async keep(from, to, contentType) {
      try {
        await client.send(
          new CopyObjectCommand({
            Bucket: bucket,
            Key: to,
            CopySource: `${bucket}/${from}`,
            // Or a compressed upload would unpack far past the size limit.
            MetadataDirective: 'REPLACE',
            ContentType: contentType,
          }),
        );
      } catch (error) {
        // Only a missing file: a missing bucket is the server's fault.
        if (error instanceof S3ServiceException && error.name === 'NoSuchKey') {
          return null;
        }

        throw error;
      }

      const head = await client.send(
        new HeadObjectCommand({ Bucket: bucket, Key: to }),
      );
      return {
        sizeBytes: head.ContentLength ?? 0,
        contentType: head.ContentType ?? '',
      };
    },

    async read(key) {
      const { Body } = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key }),
      );

      // In Node the body of a response is a stream.
      return Body as Readable;
    },

    downloadUrl(key, fileName, seconds) {
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ResponseContentDisposition: asAttachment(fileName),
        }),
        { expiresIn: seconds },
      );
    },

    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },

    async createBucket(webOrigin) {
      try {
        await client.send(new CreateBucketCommand({ Bucket: bucket }));
      } catch (error) {
        const name = error instanceof Error ? error.name : '';

        if (
          name !== 'BucketAlreadyOwnedByYou' &&
          name !== 'BucketAlreadyExists'
        ) {
          throw error;
        }
      }

      // Uploads that were never confirmed, or sent again, do not pile up.
      await client.send(
        new PutBucketLifecycleConfigurationCommand({
          Bucket: bucket,
          LifecycleConfiguration: {
            Rules: [
              {
                ID: 'expire-incoming',
                Status: 'Enabled',
                Filter: { Prefix: 'incoming/' },
                Expiration: { Days: 1 },
              },
            ],
          },
        }),
      );

      // Without this the browser refuses to send the file to another origin.
      await client.send(
        new PutBucketCorsCommand({
          Bucket: bucket,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedOrigins: [webOrigin],
                AllowedMethods: ['PUT'],
                AllowedHeaders: ['content-type'],
              },
            ],
          },
        }),
      );
    },

    close() {
      client.destroy();
    },
  };
}
