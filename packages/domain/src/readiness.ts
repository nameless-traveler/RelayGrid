/**
 * The readiness and risk rules (RG-007). They are deterministic: the same
 * records and the same date give the same answer, and every result that is not
 * `on_track` names the records it came from. Nothing here predicts anything,
 * and nothing is stored.
 */

export type ReadinessLevel = 'closed' | 'blocked' | 'at_risk' | 'on_track';

/** How severe one reason is. */
export type ReasonLevel = 'blocked' | 'at_risk';

/** In the order reasons of the same level are listed. */
export const reasonCodes = [
  'check_failed',
  'blocker_unfinished',
  'blocker_cancelled',
  'initiative_overdue',
  'checkpoint_overdue',
  'decision_overdue',
  'check_pending',
] as const;

export type ReasonCode = (typeof reasonCodes)[number];

/** A pending check counts as a risk this many days before the due date. */
export const dueSoonDays = 7;

export type WorkStatus =
  | 'planned'
  | 'not_started'
  | 'active'
  | 'in_progress'
  | 'on_hold'
  | 'completed'
  | 'cancelled';

export interface CheckFacts {
  readonly id: string;
  readonly title: string;
  readonly outcome: 'pending' | 'passed' | 'failed';
}

/** A checkpoint that the summarized one depends on. */
export interface BlockerFacts {
  readonly id: string;
  readonly title: string;
  readonly status: WorkStatus;
}

export interface CheckpointFacts {
  readonly id: string;
  readonly title: string;
  readonly workstreamId: string;
  readonly status: WorkStatus;
  /** `YYYY-MM-DD`. */
  readonly dueDate: string | null;
  readonly checks: readonly CheckFacts[];
  readonly blockers: readonly BlockerFacts[];
}

export interface DecisionFacts {
  readonly id: string;
  readonly title: string;
  readonly state: 'open' | 'decided' | 'cancelled';
  readonly dueDate: string | null;
}

export interface InitiativeFacts {
  readonly id: string;
  readonly name: string;
  readonly status: WorkStatus;
  readonly dueDate: string | null;
  readonly checkpoints: readonly CheckpointFacts[];
  readonly decisions: readonly DecisionFacts[];
}

export interface Reason {
  readonly code: ReasonCode;
  readonly level: ReasonLevel;
  /** The record that causes the reason. */
  readonly record: {
    readonly type: 'readiness_check' | 'checkpoint' | 'decision' | 'initiative';
    readonly id: string;
    readonly title: string;
  };
  /** The checkpoint the reason holds back; null for an initiative's own. */
  readonly checkpoint: {
    readonly id: string;
    readonly title: string;
    readonly workstreamId: string;
  } | null;
}

export interface CheckpointSummary {
  readonly level: ReadinessLevel;
  readonly checks: {
    readonly passed: number;
    readonly failed: number;
    readonly pending: number;
  };
  /** Blocking reasons first. */
  readonly reasons: readonly Reason[];
}

export interface InitiativeSummary {
  readonly level: ReadinessLevel;
  /** How many of its checkpoints are at each level. */
  readonly checkpoints: Readonly<Record<ReadinessLevel, number>>;
  /** Those of its checkpoints, then its own, blocking reasons first. */
  readonly reasons: readonly Reason[];
}

const closed = (status: WorkStatus) =>
  status === 'completed' || status === 'cancelled';

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function sortReasons(reasons: Reason[]): Reason[] {
  const rank = (reason: Reason) =>
    (reason.level === 'blocked' ? 0 : reasonCodes.length) +
    reasonCodes.indexOf(reason.code);

  return reasons.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      compareText(a.record.title, b.record.title) ||
      compareText(a.record.id, b.record.id) ||
      compareText(a.checkpoint?.id ?? '', b.checkpoint?.id ?? ''),
  );
}

function levelOf(reasons: readonly Reason[]): ReadinessLevel {
  if (reasons.some((reason) => reason.level === 'blocked')) {
    return 'blocked';
  }

  return reasons.length > 0 ? 'at_risk' : 'on_track';
}

/** `date` plus a number of days, both as `YYYY-MM-DD`. */
function addDays(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);

  return result.toISOString().slice(0, 10);
}

/**
 * One checkpoint on the day `today` (`YYYY-MM-DD`). A completed or cancelled
 * checkpoint is `closed` and has no reasons. Otherwise it is `blocked` by a
 * failed check or an unfinished blocker; `at_risk` when a blocker was
 * cancelled, its due date has passed, or a check is still pending within
 * {@link dueSoonDays} days of that date; and `on_track` when none of these.
 */
export function summarizeCheckpoint(
  checkpoint: CheckpointFacts,
  today: string,
): CheckpointSummary {
  const count = (outcome: CheckFacts['outcome']) =>
    checkpoint.checks.filter((check) => check.outcome === outcome).length;
  const checks = {
    passed: count('passed'),
    failed: count('failed'),
    pending: count('pending'),
  };

  if (closed(checkpoint.status)) {
    return { level: 'closed', checks, reasons: [] };
  }

  const { id, title, workstreamId, dueDate } = checkpoint;
  const held = { id, title, workstreamId };
  const reasons: Reason[] = [];
  const add = (
    code: ReasonCode,
    level: ReasonLevel,
    type: Reason['record']['type'],
    record: { readonly id: string; readonly title: string },
  ) => {
    reasons.push({
      code,
      level,
      record: { type, id: record.id, title: record.title },
      checkpoint: held,
    });
  };
  const dueSoon = dueDate !== null && dueDate <= addDays(today, dueSoonDays);

  for (const check of checkpoint.checks) {
    if (check.outcome === 'failed') {
      add('check_failed', 'blocked', 'readiness_check', check);
    } else if (check.outcome === 'pending' && dueSoon) {
      add('check_pending', 'at_risk', 'readiness_check', check);
    }
  }

  for (const blocker of checkpoint.blockers) {
    if (blocker.status === 'cancelled') {
      add('blocker_cancelled', 'at_risk', 'checkpoint', blocker);
    } else if (blocker.status !== 'completed') {
      add('blocker_unfinished', 'blocked', 'checkpoint', blocker);
    }
  }

  if (dueDate !== null && dueDate < today) {
    add('checkpoint_overdue', 'at_risk', 'checkpoint', held);
  }

  return { level: levelOf(reasons), checks, reasons: sortReasons(reasons) };
}

/**
 * One initiative on the day `today`. A completed or cancelled initiative is
 * `closed` and has no reasons. Otherwise it collects the reasons of its
 * checkpoints, and adds `at_risk` ones for an open decision or for the
 * initiative itself past its due date. Its level is the most severe of them.
 */
export function summarizeInitiative(
  initiative: InitiativeFacts,
  today: string,
): InitiativeSummary {
  const summaries = initiative.checkpoints.map((checkpoint) =>
    summarizeCheckpoint(checkpoint, today),
  );
  const checkpoints = { closed: 0, blocked: 0, at_risk: 0, on_track: 0 };

  for (const { level } of summaries) {
    checkpoints[level] += 1;
  }

  if (closed(initiative.status)) {
    return { level: 'closed', checkpoints, reasons: [] };
  }

  const reasons = summaries.flatMap((summary) => summary.reasons);
  const overdue = (dueDate: string | null) =>
    dueDate !== null && dueDate < today;

  for (const decision of initiative.decisions) {
    if (decision.state === 'open' && overdue(decision.dueDate)) {
      reasons.push({
        code: 'decision_overdue',
        level: 'at_risk',
        record: { type: 'decision', id: decision.id, title: decision.title },
        checkpoint: null,
      });
    }
  }

  if (overdue(initiative.dueDate)) {
    reasons.push({
      code: 'initiative_overdue',
      level: 'at_risk',
      record: { type: 'initiative', id: initiative.id, title: initiative.name },
      checkpoint: null,
    });
  }

  return {
    level: levelOf(reasons),
    checkpoints,
    reasons: sortReasons(reasons),
  };
}
