import {
  updateInitiativeBodySchema,
  type UpdateInitiativeBody,
} from '@relaygrid/contracts';

import {
  beforeStartText,
  fieldProblemsFromIssues,
  hasProblems,
  type FieldProblems,
} from '../../../../../initiative-form';
import type { Initiative } from '../../../../../initiatives';

/** What the form holds: the text of each input. An empty date is no date, and an empty owner is no owner. */
export interface InitiativeValues {
  name: string;
  status: string;
  startDate: string;
  dueDate: string;
  ownerUserId: string;
}

export function valuesOf(initiative: Initiative): InitiativeValues {
  return {
    name: initiative.name,
    status: initiative.status,
    startDate: initiative.startDate ?? '',
    dueDate: initiative.dueDate ?? '',
    ownerUserId: initiative.ownerUserId ?? '',
  };
}

export type Check =
  | { kind: 'nothing' }
  | { kind: 'problems'; problems: FieldProblems }
  | { kind: 'change'; body: UpdateInitiativeBody; next: InitiativeValues };

const emptyToNull = (text: string) => (text === '' ? null : text);

/**
 * What saving the form would do. Only what differs from the values the form
 * started with is sent (the API refuses an empty change, and a change to
 * nothing is not worth a request), run through the contract's schema, then
 * through the one rule it cannot hold: a due date is not before the start
 * date, counting the date that is already stored. `next` is what the form
 * holds once the change is saved.
 */
export function checkChanges(
  initial: InitiativeValues,
  current: InitiativeValues,
): Check {
  const body: Record<string, string | null> = {};

  if (current.name.trim() !== initial.name) {
    body.name = current.name;
  }

  if (current.status !== initial.status) {
    body.status = current.status;
  }

  if (current.startDate !== initial.startDate) {
    body.startDate = emptyToNull(current.startDate);
  }

  if (current.dueDate !== initial.dueDate) {
    body.dueDate = emptyToNull(current.dueDate);
  }

  if (current.ownerUserId !== initial.ownerUserId) {
    body.ownerUserId = emptyToNull(current.ownerUserId);
  }

  if (Object.keys(body).length === 0) {
    return { kind: 'nothing' };
  }

  const result = updateInitiativeBodySchema.safeParse(body);
  const problems: FieldProblems = result.success
    ? {}
    : fieldProblemsFromIssues(
        result.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          // The API reports a refinement (the date range, a control character) as `invalid`.
          code: issue.code === 'custom' ? 'invalid' : issue.code,
        })),
      );

  if (
    problems.startDate === undefined &&
    problems.dueDate === undefined &&
    // An empty date is no date: an empty start is before every due date, and an empty due date is no due date.
    current.dueDate !== '' &&
    current.dueDate < current.startDate
  ) {
    problems.dueDate = beforeStartText;
  }

  if (!result.success || hasProblems(problems)) {
    return { kind: 'problems', problems };
  }

  return {
    kind: 'change',
    body: result.data,
    next: {
      ...current,
      name: result.data.name ?? initial.name,
    },
  };
}
