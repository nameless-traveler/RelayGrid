/**
 * Who an event concerns (RG-009): a member is told when a checkpoint assigned
 * to them changes, when a readiness check or decision they own changes, and
 * when something their checkpoint was waiting on is finished. Never about what
 * they did themselves; the writer of notifications leaves them out.
 */
export type Audience =
  | { readonly kind: 'assignees'; readonly checkpointId: string }
  | { readonly kind: 'waiting_on'; readonly checkpointId: string }
  | {
      readonly kind: 'owner';
      readonly record: 'readiness_check' | 'decision';
      readonly id: string;
      /** The record is gone; its last owner is read from its history. */
      readonly deleted?: boolean;
    };

const assigned = (checkpointId: unknown): Audience[] =>
  typeof checkpointId === 'string' ? [{ kind: 'assignees', checkpointId }] : [];

function owned(
  record: 'readiness_check' | 'decision',
  deleted: boolean,
  id: unknown,
): Audience[] {
  if (typeof id !== 'string') return [];

  return [{ kind: 'owner', record, id, ...(deleted ? { deleted } : {}) }];
}

/** By the event's type and payload; an event that concerns nobody gives none. */
export function notificationAudiences(
  type: string,
  payload: Readonly<Record<string, unknown>>,
): Audience[] {
  const [subject, verb] = type.split('.');
  const deleted = verb === 'deleted';

  switch (subject) {
    case 'checkpoint':
      // A member gets one notification an event, from the first audience that
      // names them: that something they waited on finished is the news.
      return verb === 'completed' && typeof payload['checkpointId'] === 'string'
        ? [
            { kind: 'waiting_on', checkpointId: payload['checkpointId'] },
            ...assigned(payload['checkpointId']),
          ]
        : assigned(payload['checkpointId']);
    case 'dependency':
      // The checkpoint that now waits, or no longer does.
      return assigned(payload['toCheckpointId']);
    case 'readiness_check':
      return owned('readiness_check', deleted, payload['checkId']);
    case 'decision':
      return owned('decision', deleted, payload['decisionId']);
    default:
      return [];
  }
}
