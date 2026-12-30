import { z } from 'zod';

/**
 * What may be attached (docs/DECISIONS.md, RG-010). The database repeats the
 * types and the size in checks; a test compares them.
 */
export const attachmentTypes = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'application/pdf': ['pdf'],
  'text/plain': ['txt', 'log'],
  'text/csv': ['csv'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': [
    'docx',
  ],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
} as const;

export type AttachmentType = keyof typeof attachmentTypes;

export const attachmentContentTypes = Object.keys(
  attachmentTypes,
) as AttachmentType[];

export const maxAttachmentBytes = 10 * 1024 * 1024;
export const maxAttachmentsPerCheckpoint = 20;
export const maxAttachmentNameLength = 200;

const fileNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(maxAttachmentNameLength)
  // No path, and nothing invisible that could disguise the extension.
  .refine((name) => !/[\p{Cc}\p{Cf}\\/]/u.test(name), {
    message: 'A file name without a path or control characters.',
  });

export const createAttachmentBodySchema = z
  .strictObject({
    fileName: fileNameSchema,
    contentType: z.enum(attachmentContentTypes),
    sizeBytes: z.int().min(1).max(maxAttachmentBytes),
  })
  .refine(
    ({ fileName, contentType }) => {
      const extension = fileName.split('.').pop()!.toLowerCase();

      return (
        fileName.includes('.') &&
        (attachmentTypes[contentType] as readonly string[]).includes(extension)
      );
    },
    {
      path: ['fileName'],
      message: 'The file name does not end as its type does.',
    },
  )
  .meta({ id: 'CreateAttachmentRequest' });

export type CreateAttachmentBody = z.infer<typeof createAttachmentBodySchema>;

export const attachmentSchema = z
  .object({
    id: z.uuid(),
    status: z
      .enum(['ready', 'checking', 'refused'])
      .describe(
        'Only a `ready` file can be downloaded. `checking` waits for the virus scan and `refused` did not pass it; only the uploader sees those.',
      ),
    checkpointId: z.uuid(),
    fileName: z.string(),
    contentType: z.string(),
    sizeBytes: z.int(),
    uploadedByUserId: z
      .uuid()
      .nullable()
      .describe(
        'Owners and operators see it; anyone else only when it is themselves.',
      ),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Attachment' });

export type Attachment = z.infer<typeof attachmentSchema>;

export const attachmentResponseSchema = z
  .object({ attachment: attachmentSchema })
  .meta({ id: 'AttachmentResponse' });

export const attachmentListResponseSchema = z
  .object({
    items: z.array(attachmentSchema),
    virusScanning: z
      .boolean()
      .describe('Whether a file is checked for viruses before it is added.'),
  })
  .meta({ id: 'AttachmentList' });

export const attachmentUploadResponseSchema = z
  .object({
    attachmentId: z.uuid(),
    upload: z.object({
      url: z.url(),
      headers: z
        .record(z.string(), z.string())
        .describe('Send these with the `PUT`, with the file as the body.'),
      expiresAt: z.iso.datetime(),
    }),
  })
  .meta({ id: 'AttachmentUpload' });

export const attachmentDownloadResponseSchema = z
  .object({ url: z.url(), expiresAt: z.iso.datetime() })
  .meta({ id: 'AttachmentDownload' });
