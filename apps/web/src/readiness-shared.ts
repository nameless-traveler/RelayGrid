import type {
  decisionStates,
  readinessLevels,
  reasonCodes,
  readinessOutcomes,
} from '@relaygrid/contracts';

import { checkpointHref } from './checkpoint-shared';
import { detailHref } from './initiative-shared';

/**
 * Words and addresses for readiness, checks, and decisions. The rules are the
 * API's (`packages/domain`); this only names what it answered. Nothing here
 * touches the API or the session.
 */

export type ReadinessLevel = (typeof readinessLevels)[number];
export type ReasonCode = (typeof reasonCodes)[number];
export type CheckOutcome = (typeof readinessOutcomes)[number];
export type DecisionState = (typeof decisionStates)[number];

const levelLabels: Record<ReadinessLevel, string> = {
  closed: 'Closed',
  blocked: 'Blocked',
  at_risk: 'At risk',
  on_track: 'On track',
};

export function levelLabel(level: ReadinessLevel): string {
  return levelLabels[level];
}

const reasonTexts: Record<ReasonCode, string> = {
  check_failed: 'Failed check',
  blocker_unfinished: 'Waits for an unfinished checkpoint',
  blocker_cancelled: 'Depends on a cancelled checkpoint',
  initiative_overdue: 'The initiative is past its due date',
  checkpoint_overdue: 'Checkpoint past its due date',
  decision_overdue: 'Decision past its due date',
  check_pending: 'Check still pending',
};

export function reasonText(code: ReasonCode): string {
  return reasonTexts[code];
}

/**
 * How far a checkpoint's checks have got. "Partially tested" is some passed
 * while others are still pending; it is worked out here from the counts and
 * never set by hand.
 */
export function testingText({
  passed,
  failed,
  pending,
}: {
  passed: number;
  failed: number;
  pending: number;
}): string {
  const total = passed + failed + pending;

  if (total === 0) {
    return 'There are no readiness checks to count.';
  }

  const counts = `${passed} of ${total} ${total === 1 ? 'check' : 'checks'} passed, ${failed} failed, ${pending} pending.`;

  return passed > 0 && pending > 0 ? `Partially tested: ${counts}` : counts;
}

export function checkpointCountsText(
  counts: Record<ReadinessLevel, number>,
): string {
  const { blocked, at_risk, on_track, closed } = counts;

  return blocked + at_risk + on_track + closed === 0
    ? 'There are no checkpoints to count.'
    : `Checkpoints: ${blocked} blocked, ${at_risk} at risk, ${on_track} on track, ${closed} closed.`;
}

const outcomeLabels: Record<CheckOutcome, string> = {
  pending: 'Pending',
  passed: 'Passed',
  failed: 'Failed',
};

export function outcomeLabel(outcome: CheckOutcome): string {
  return outcomeLabels[outcome];
}

/** The outcome with what it was recorded against, when a version was typed. */
export function outcomeText(
  outcome: CheckOutcome,
  testedVersion: string | null,
): string {
  if (testedVersion === null) {
    return outcomeLabels[outcome];
  }

  return outcome === 'pending'
    ? `Pending. Last tested on version ${testedVersion}`
    : `${outcomeLabels[outcome]} on version ${testedVersion}`;
}

/** What one review did, and on which version. */
export function reviewText(
  action: 'passed' | 'failed' | 'reset',
  testedVersion: string | null,
): string {
  return action === 'reset'
    ? 'Reset to pending'
    : outcomeText(action, testedVersion);
}

/**
 * Who reviewed. The API names everyone to owners and operators, and anyone
 * else only to themselves, so a name shown to them is their own.
 */
export function reviewerText(
  reviewer: { userId?: string; name: string } | null,
  seesAll: boolean,
  formerNames: Record<string, string> = {},
): string {
  if (reviewer === null) {
    return 'Reviewed by another member';
  }

  return `Reviewed by ${seesAll ? (formerNames[reviewer.userId ?? ''] ?? reviewer.name) : 'you'}`;
}

/** When, in UTC, as `24 December 2026, 09:32 UTC`. */
export function reviewTimeText(createdAt: string): string {
  const time = new Date(createdAt);
  const date = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(time);

  return `${date}, ${time.toISOString().slice(11, 16)} UTC`;
}

const stateLabels: Record<DecisionState, string> = {
  open: 'Open',
  decided: 'Decided',
  cancelled: 'Cancelled',
};

export function decisionStateLabel(state: DecisionState): string {
  return stateLabels[state];
}

export interface Command {
  /** The last segment of the API's address. */
  readonly name: string;
  readonly label: string;
  /** What is said once it is done. */
  readonly done: string;
  /** It records a result, so it takes what was tested. */
  readonly records?: boolean;
}

const pass = {
  name: 'pass',
  label: 'Mark passed',
  done: 'The check is marked passed.',
  records: true,
};
const fail = {
  name: 'fail',
  label: 'Mark failed',
  done: 'The check is marked failed.',
  records: true,
};
const passAgain = {
  ...pass,
  label: 'Passed again',
  done: 'The new pass is recorded.',
};
const failAgain = {
  ...fail,
  label: 'Failed again',
  done: 'The new failure is recorded.',
};
const reset = {
  name: 'reset',
  label: 'Reset to pending',
  done: 'The check is pending again.',
};

/** The commands that change something from each outcome, retests included. */
export function checkCommands(outcome: CheckOutcome): readonly Command[] {
  return {
    pending: [pass, fail],
    passed: [passAgain, fail, reset],
    failed: [pass, failAgain, reset],
  }[outcome];
}

const reopen = {
  name: 'reopen',
  label: 'Reopen',
  done: 'The decision is open again.',
};

export function decisionCommandsFor(state: DecisionState): readonly Command[] {
  return state === 'open'
    ? [
        {
          name: 'decide',
          label: 'Mark decided',
          done: 'The decision is marked decided.',
        },
        {
          name: 'cancel',
          label: 'Cancel decision',
          done: 'The decision is cancelled.',
        },
      ]
    : [reopen];
}

/** A checkpoint's page, or a later page of its checks (`?checks=`). */
export function checksHref(
  slug: string,
  initiativeId: string,
  workstreamId: string,
  checkpointId: string,
  cursor?: string,
): string {
  const base = checkpointHref(slug, initiativeId, workstreamId, checkpointId);

  return cursor === undefined
    ? base
    : `${base}?checks=${encodeURIComponent(cursor)}`;
}

export function newCheckHref(
  slug: string,
  initiativeId: string,
  workstreamId: string,
  checkpointId: string,
): string {
  return `${checkpointHref(slug, initiativeId, workstreamId, checkpointId)}/checks/new`;
}

export function checkHref(
  slug: string,
  initiativeId: string,
  workstreamId: string,
  checkpointId: string,
  checkId: string,
): string {
  return `${checkpointHref(slug, initiativeId, workstreamId, checkpointId)}/checks/${encodeURIComponent(checkId)}`;
}

/** An initiative's page, or a later page of its decisions (`?decisions=`). */
export function decisionsHref(
  slug: string,
  initiativeId: string,
  cursor?: string,
): string {
  const base = detailHref(slug, initiativeId);

  return cursor === undefined
    ? base
    : `${base}?decisions=${encodeURIComponent(cursor)}`;
}

export function newDecisionHref(slug: string, initiativeId: string): string {
  return `${detailHref(slug, initiativeId)}/decisions/new`;
}

export function decisionHref(
  slug: string,
  initiativeId: string,
  decisionId: string,
): string {
  return `${detailHref(slug, initiativeId)}/decisions/${encodeURIComponent(decisionId)}`;
}

/**
 * The address of a checkpoint known only by its id (a blocker may be in any
 * initiative): that page reads it and sends the visitor on.
 */
export function checkpointByIdHref(slug: string, checkpointId: string): string {
  return `/orgs/${encodeURIComponent(slug)}/checkpoints/${encodeURIComponent(checkpointId)}`;
}
