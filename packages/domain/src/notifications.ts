/**
 * Who an event concerns (RG-009): a member is told when a checkpoint assigned
 * to them changes, when a readiness check or decision they own changes, and
 * when something their checkpoint was waiting on is finished. They are also
 * told when work is taken from them: they are taken off a checkpoint, they no
 * longer own a check or decision, or something they waited on is cancelled.
 * Never about what they did themselves; the writer of notifications leaves
 * them out.
 */
export type Audience =
  | { readonly kind: 'assignees'; readonly checkpointId: string }
  | {
      readonly kind: 'waiting_on';
      readonly checkpointId: string;
      /** It was cancelled, not finished. */
      readonly cancelled?: boolean;
    }
  | {
      readonly kind: 'owner';
      readonly record: 'readiness_check' | 'decision';
      readonly id: string;
      /** The record is gone; its last owner is read from its history. */
      readonly deleted?: boolean;
    }
  // Who lost a place or a record is read from the history row of the change.
  | {
      readonly kind: 'unassigned';
      readonly checkpointId: string;
      readonly activityId: string;
    }
  | {
      readonly kind: 'former_owner';
      readonly record: 'readiness_check' | 'decision';
      readonly id: string;
      readonly activityId: string;
    };

const assigned = (checkpointId: unknown): Audience[] =>
  typeof checkpointId === 'string' ? [{ kind: 'assignees', checkpointId }] : [];

/** The history row of an update that changed `field`, if this was one. */
function changing(
  field: string,
  payload: Readonly<Record<string, unknown>>,
): string | undefined {
  const { changedFields, activityId } = payload;

  return Array.isArray(changedFields) &&
    changedFields.includes(field) &&
    typeof activityId === 'string'
    ? activityId
    : undefined;
}

function owned(
  record: 'readiness_check' | 'decision',
  verb: string | undefined,
  id: unknown,
  payload: Readonly<Record<string, unknown>>,
): Audience[] {
  if (typeof id !== 'string') return [];

  const deleted = verb === 'deleted';
  const activityId =
    verb === 'updated' ? changing('ownerUserId', payload) : undefined;

  return [
    { kind: 'owner', record, id, ...(deleted ? { deleted } : {}) },
    ...(activityId
      ? [{ kind: 'former_owner' as const, record, id, activityId }]
      : []),
  ];
}

/** By the event's type and payload; an event that concerns nobody gives none. */
export function notificationAudiences(
  type: string,
  payload: Readonly<Record<string, unknown>>,
): Audience[] {
  const [subject, verb] = type.split('.');

  switch (subject) {
    case 'checkpoint': {
      const checkpointId = payload['checkpointId'];

      if (typeof checkpointId !== 'string') return [];

      // A member gets one notification an event, from the first audience that
      // names them. That something they waited on finished is the news; that
      // their own checkpoint was cancelled comes before what waited on it. And
      // whoever has the work again by now is named as its assignee first, so
      // they are not told it was taken; `owned` does the same with its owner.
      if (verb === 'completed') {
        return [
          { kind: 'waiting_on', checkpointId },
          ...assigned(checkpointId),
        ];
      }

      if (verb === 'cancelled') {
        return [
          ...assigned(checkpointId),
          { kind: 'waiting_on', checkpointId, cancelled: true },
        ];
      }

      const activityId =
        verb === 'updated' ? changing('assigneeUserIds', payload) : undefined;

      return [
        ...assigned(checkpointId),
        ...(activityId
          ? [{ kind: 'unassigned' as const, checkpointId, activityId }]
          : []),
      ];
    }
    case 'dependency':
      // The checkpoint that now waits, or no longer does.
      return assigned(payload['toCheckpointId']);
    case 'readiness_check':
      return owned('readiness_check', verb, payload['checkId'], payload);
    case 'decision':
      return owned('decision', verb, payload['decisionId'], payload);
    default:
      return [];
  }
}
