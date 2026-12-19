import type { Workstream } from '../../../../../../../workstreams';

/**
 * One workstream, read only: what a contributor or viewer sees. The owner is
 * shown only when it is the visitor, since the API gives no one else's to
 * these roles (and a name is not theirs to read, see `members.ts`).
 */
export function WorkstreamDetails({
  workstream,
  userId,
}: {
  workstream: Workstream;
  userId: string;
}) {
  return workstream.ownerUserId === userId ? (
    <dl className="initiative-facts">
      <dt>Owner</dt>
      <dd>You</dd>
    </dl>
  ) : (
    <p>Nothing else is shared with you about this workstream.</p>
  );
}
