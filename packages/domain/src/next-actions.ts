/**
 * What a member should look at next (RG-009). Like the readiness rules it
 * builds on, the answer is worked out from the records and the date, never
 * stored, and every item says why it is there.
 */
import {
  dueSoonDays,
  summarizeCheckpoint,
  type CheckpointFacts,
  type Reason,
  type ReasonCode,
  type WorkStatus,
} from './readiness.js';

/** In the order the queue lists them. */
export const nextActionGroups = [
  'attention',
  'due_soon',
  'ready',
  'waiting',
] as const;

export type NextActionGroup = (typeof nextActionGroups)[number];

interface Place {
  readonly id: string;
  readonly name: string;
  readonly status: WorkStatus;
}

/** A checkpoint the member is assigned to, or holding a check they own. */
export interface MemberCheckpointFacts extends CheckpointFacts {
  readonly initiative: Place;
  readonly assigned: boolean;
  readonly ownedCheckIds: readonly string[];
}

export interface MemberFacts {
  readonly checkpoints: readonly MemberCheckpointFacts[];
  /** The open decisions the member owns. */
  readonly decisions: readonly {
    readonly id: string;
    readonly title: string;
    readonly dueDate: string | null;
    readonly initiative: Place;
  }[];
}

export interface NextAction {
  readonly kind: 'checkpoint' | 'readiness_check' | 'decision';
  readonly id: string;
  readonly title: string;
  /** What makes it this member's. */
  readonly because: 'assigned_to_you' | 'you_own_it';
  readonly group: NextActionGroup;
  /** A check is due when its checkpoint is. */
  readonly dueDate: string | null;
  readonly initiative: { readonly id: string; readonly name: string };
  /** The checkpoint it is, or is on; null for a decision. */
  readonly checkpoint: {
    readonly id: string;
    readonly title: string;
    readonly workstreamId: string;
  } | null;
  /** What holds it back or puts it at risk; empty when nothing does. */
  readonly reasons: readonly Reason[];
}

const finished = (status: WorkStatus) =>
  status === 'completed' || status === 'cancelled';

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function addDays(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);

  return result.toISOString().slice(0, 10);
}

/**
 * The queue on the day `today` (`YYYY-MM-DD`). Work of a completed or
 * cancelled initiative or checkpoint is left out, and so is a passed check.
 *
 * - `attention`: past its due date, a failed check, or (for a checkpoint) a
 *   cancelled blocker.
 * - `waiting`: a checkpoint that still waits for another. A check does not
 *   wait: part of the work can be tested before all of it is built.
 * - `due_soon`: due within {@link dueSoonDays} days.
 * - `ready`: the rest.
 *
 * Within a group: by due date (none last), then title, then id.
 */
export function listNextActions(
  { checkpoints, decisions }: MemberFacts,
  today: string,
): NextAction[] {
  const soon = addDays(today, dueSoonDays);
  const groupOf = (
    dueDate: string | null,
    urgent: boolean,
    waits = false,
  ): NextActionGroup => {
    if (urgent || (dueDate !== null && dueDate < today)) return 'attention';
    if (waits) return 'waiting';

    return dueDate !== null && dueDate <= soon ? 'due_soon' : 'ready';
  };
  const actions: NextAction[] = [];

  for (const facts of checkpoints) {
    const { initiative, dueDate } = facts;

    if (finished(initiative.status) || finished(facts.status)) continue;

    const { reasons } = summarizeCheckpoint(facts, today);
    const has = (...codes: ReasonCode[]) =>
      reasons.some((reason) => codes.includes(reason.code));
    const shared = {
      dueDate,
      initiative: { id: initiative.id, name: initiative.name },
      checkpoint: {
        id: facts.id,
        title: facts.title,
        workstreamId: facts.workstreamId,
      },
    };

    if (facts.assigned) {
      actions.push({
        ...shared,
        kind: 'checkpoint',
        id: facts.id,
        title: facts.title,
        because: 'assigned_to_you',
        group: groupOf(
          dueDate,
          has('check_failed', 'blocker_cancelled'),
          has('blocker_unfinished'),
        ),
        reasons,
      });
    }

    for (const check of facts.checks) {
      if (!facts.ownedCheckIds.includes(check.id)) continue;
      if (check.outcome === 'passed') continue;

      actions.push({
        ...shared,
        kind: 'readiness_check',
        id: check.id,
        title: check.title,
        because: 'you_own_it',
        group: groupOf(dueDate, check.outcome === 'failed'),
        // Its own result, and what concerns its checkpoint as a whole.
        reasons: reasons.filter(
          ({ record }) =>
            record.type !== 'readiness_check' || record.id === check.id,
        ),
      });
    }
  }

  for (const decision of decisions) {
    const { initiative, dueDate } = decision;

    if (finished(initiative.status)) continue;

    actions.push({
      kind: 'decision',
      id: decision.id,
      title: decision.title,
      because: 'you_own_it',
      group: groupOf(dueDate, false),
      dueDate,
      initiative: { id: initiative.id, name: initiative.name },
      checkpoint: null,
      reasons:
        dueDate !== null && dueDate < today
          ? [
              {
                code: 'decision_overdue',
                level: 'at_risk',
                record: {
                  type: 'decision',
                  id: decision.id,
                  title: decision.title,
                },
                checkpoint: null,
              },
            ]
          : [],
    });
  }

  return actions.sort(
    (a, b) =>
      nextActionGroups.indexOf(a.group) - nextActionGroups.indexOf(b.group) ||
      // No date sorts after every date.
      compareText(a.dueDate ?? '9999', b.dueDate ?? '9999') ||
      compareText(a.title, b.title) ||
      compareText(a.id, b.id),
  );
}
