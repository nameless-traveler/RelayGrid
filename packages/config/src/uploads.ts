import { z } from 'zod';

/** The virus scanner as `host:port`, or empty: then uploads are not scanned. */
export const clamavAddressSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .regex(
        /^(\[[\da-f:]+\]|[^\s:/[\]]+):\d{1,5}$/i,
        'Use host:port, for example localhost:3310',
      ),
  ])
  .transform((value) => {
    if (value === '') return undefined;

    const colon = value.lastIndexOf(':');

    return {
      host: value.slice(0, colon).replace(/^\[|\]$/g, ''),
      port: Number(value.slice(colon + 1)),
    };
  })
  .pipe(
    z
      .object({ host: z.string(), port: z.number().int().min(1).max(65_535) })
      .optional(),
  );

/** The object storage that holds attachments, shared by the API and worker. */
export const s3Settings = {
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
};
