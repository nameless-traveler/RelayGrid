import {
  attachmentListResponseSchema,
  type Attachment,
} from '@relaygrid/contracts';

import { read } from './checkpoints';

/**
 * The files on a checkpoint, oldest first (a checkpoint holds 20 at most), and
 * whether a new one is scanned for viruses.
 */
export async function fetchAttachments(
  slug: string,
  checkpointId: string,
): Promise<{ items: Attachment[]; virusScanning: boolean }> {
  return attachmentListResponseSchema.parse(
    await read(
      `/v1/orgs/${encodeURIComponent(slug)}/checkpoints/${encodeURIComponent(checkpointId)}/attachments`,
      '/v1/orgs/:slug/checkpoints/:id/attachments',
    ),
  );
}
