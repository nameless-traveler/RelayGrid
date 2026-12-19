import type { Initiative } from '../../../../../initiatives';
import { statusLabel } from '../../../../../initiative-shared';

function Date({ value }: { value: string | null }) {
  return value === null ? <>Not set</> : <time dateTime={value}>{value}</time>;
}

/**
 * One initiative, read only: what a contributor or viewer sees. The owner is
 * shown only when it is the visitor, since the API gives no one else's to
 * these roles (and a name is not theirs to read, see `members.ts`).
 */
export function InitiativeDetails({
  initiative,
  userId,
}: {
  initiative: Initiative;
  userId: string;
}) {
  return (
    <dl className="initiative-facts">
      <dt>Status</dt>
      <dd>{statusLabel(initiative.status)}</dd>
      <dt>Start date</dt>
      <dd>
        <Date value={initiative.startDate} />
      </dd>
      <dt>Due date</dt>
      <dd>
        <Date value={initiative.dueDate} />
      </dd>
      {initiative.ownerUserId === userId ? (
        <>
          <dt>Owner</dt>
          <dd>You</dd>
        </>
      ) : null}
    </dl>
  );
}
