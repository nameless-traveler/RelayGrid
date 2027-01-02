import type { ActivityEventResponse } from '@relaygrid/contracts';

const nouns: Record<string, string> = {
  initiative: 'initiative',
  workstream: 'workstream',
  checkpoint: 'checkpoint',
  readiness_check: 'readiness check',
  decision: 'decision',
  attachment: 'file',
};

const fieldNames: Record<string, string> = {
  name: 'name',
  title: 'title',
  status: 'status',
  startDate: 'start date',
  dueDate: 'due date',
  ownerUserId: 'owner',
  assigneeUserIds: 'assignees',
};

const verbs: Record<string, string> = {
  created: 'created',
  deleted: 'deleted',
  started: 'started',
  completed: 'completed',
  reopened: 'reopened',
  cancelled: 'cancelled',
  decided: 'decided',
  reset: 'reset',
  added: 'added',
};

/**
 * One event as a sentence that follows the name of who did it: `before`, then
 * the `record` if it has a name, then `after`.
 */
export interface ActivitySentence {
  readonly before: string;
  readonly record: string | null;
  readonly after: string;
}

const text = (value: unknown) =>
  typeof value === 'string' && value !== '' ? value : null;

const list = (words: readonly string[]) =>
  words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

const sentence = (
  before: string,
  record: string | null = null,
  after = '',
): ActivitySentence => ({ before, record, after });

function aRole(role: unknown): string {
  const name = text(role) ?? 'member';

  return `${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}`;
}

export function activitySentence(
  event: ActivityEventResponse,
): ActivitySentence {
  const { payload, subjectName } = event;
  const member = subjectName ?? 'a member';

  switch (event.type) {
    case 'organization.created':
      return sentence('created the organization');
    case 'member.joined':
      return sentence(`joined as ${aRole(payload.role)}`);
    case 'member.left':
      return sentence('left the organization');
    case 'member.removed':
      return sentence('removed', member);
    case 'member.role_changed':
      return sentence(
        'changed the role of',
        member,
        ` from ${text(payload.from) ?? 'another role'} to ${text(payload.to) ?? 'another role'}`,
      );
    case 'invitation.created':
      return sentence(`invited someone as ${aRole(payload.role)}`);
    case 'invitation.withdrawn':
      return sentence(`withdrew an invitation for ${aRole(payload.role)}`);
    case 'dependency.added':
    case 'dependency.removed': {
      const from = text(payload.fromTitle) ?? 'a checkpoint';
      const to = text(payload.toTitle) ?? 'another';

      return sentence(
        event.type === 'dependency.added'
          ? `made “${from}” block “${to}”`
          : `stopped “${from}” blocking “${to}”`,
      );
    }
  }

  const [subject = '', verb = ''] = event.type.split('.');
  const noun = nouns[subject] ?? 'record';
  // A record that is gone keeps the name its own event wrote down.
  const record =
    subjectName ??
    text(payload.title) ??
    text(payload.name) ??
    text(payload.fileName);
  const the = record === null ? `a ${noun}` : `the ${noun}`;

  if (event.type === 'attachment.refused') {
    return sentence(`had ${the}`, record, ' refused by the virus check');
  }

  if (verb === 'passed' || verb === 'failed') {
    return sentence(`marked ${the}`, record, ` as ${verb}`);
  }

  if (verb === 'updated') {
    const changes = payload.changes;
    const fields =
      typeof changes === 'object' && changes !== null
        ? Object.keys(changes).map((key) => fieldNames[key] ?? 'details')
        : [];

    return sentence(
      `changed the ${list([...new Set(fields)]) || 'details'} of ${the}`,
      record,
    );
  }

  return sentence(`${verbs[verb] ?? 'changed'} ${the}`, record);
}

/** The page of the record an event is about, for those that have one. */
export function activityHref(
  slug: string,
  event: ActivityEventResponse,
): string | null {
  const base = `/orgs/${encodeURIComponent(slug)}`;

  // Gone, or never named: there is no page to go to.
  if (event.subjectName === null) {
    return null;
  }

  switch (event.subjectType) {
    case 'initiative':
      return `${base}/initiatives/${event.subjectId}`;
    case 'checkpoint':
      return `${base}/checkpoints/${event.subjectId}`;
    default:
      return null;
  }
}
