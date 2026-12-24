import { redirect } from 'next/navigation';

import { checkpointHref } from '../../../../../checkpoint-shared';
import { fetchCheckpoint } from '../../../../../checkpoints';
import { requireUser } from '../../../../../session';

/**
 * A checkpoint by its id alone: a reason names a blocker without saying where
 * it is, so this reads it and sends the visitor to its page.
 */
export default async function CheckpointById({
  params,
}: {
  params: Promise<{ orgSlug: string; checkpointId: string }>;
}) {
  await requireUser();

  const { orgSlug, checkpointId } = await params;
  const checkpoint = await fetchCheckpoint(orgSlug, checkpointId);

  redirect(
    checkpointHref(
      orgSlug,
      checkpoint.initiativeId,
      checkpoint.workstreamId,
      checkpoint.id,
    ),
  );
}
