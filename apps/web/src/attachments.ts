import {
  attachmentListResponseSchema,
  type Attachment,
} from '@relaygrid/contracts';

import { read } from './checkpoints';

/** The files on a checkpoint, oldest first. A checkpoint holds 20 at most. */
export async function fetchAttachments(
  slug: string,
  checkpointId: string,
): Promise<Attachment[]> {
  return attachmentListResponseSchema.parse(
    await read(
      `/v1/orgs/${encodeURIComponent(slug)}/checkpoints/${encodeURIComponent(checkpointId)}/attachments`,
      '/v1/orgs/:slug/checkpoints/:id/attachments',
    ),
  ).items;
}
