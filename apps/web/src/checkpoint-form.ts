import {
  createCheckpointBodySchema,
  errorBodySchema,
  maxCheckpointAssignees,
  maxCheckpointTitleLength,
  updateCheckpointBodySchema,
  type CreateCheckpointBody,
  type UpdateCheckpointBody,
} from '@relaygrid/contracts';

import type { Checkpoint } from './checkpoints';
import { outcomeFromResponse, type Failure } from './initiative-form';

/** What the form holds. An empty due date is no due date. */
export interface CheckpointValues {
  title: string;
  dueDate: string;
  assigneeUserIds: readonly string[];
}

export const emptyCheckpoint: CheckpointValues = {
  title: '',
  dueDate: '',
  assigneeUserIds: [],
};

export function checkpointValuesOf(checkpoint: Checkpoint): CheckpointValues {
  return {
    title: checkpoint.title,
    dueDate: checkpoint.dueDate ?? '',
    assigneeUserIds: checkpoint.assigneeUserIds,
  };
}

/** What can be shown next to an input. Text is chosen from a code, never from the server's message (ADR 0007). */
export interface CheckpointProblems {
  title?: string | undefined;
  dueDate?: string | undefined;
  assigneeUserIds?: string | undefined;
}

const titleTexts: Record<string, string> = {
  too_small: 'Enter a title for the checkpoint.',
  invalid_type: 'Enter a title for the checkpoint.',
  too_big: `Use ${maxCheckpointTitleLength} characters or fewer.`,
  invalid: 'Use one line of text, without control characters.',
};

/** The first issue of a field decides its text. */
function problemsOf(
  issues: ReadonlyArray<{ path: string; code: string }>,
): CheckpointProblems {
  const problems: CheckpointProblems = {};

  for (const { path, code } of issues) {
    if (path === 'title') {
      problems.title ??= titleTexts[code] ?? 'Check the title and try again.';
    } else if (path === 'dueDate') {
      problems.dueDate ??= 'Check the date and try again.';
    } else if (path.startsWith('assigneeUserIds')) {
      problems.assigneeUserIds ??=
        code === 'too_big'
          ? `Choose ${maxCheckpointAssignees} members or fewer.`
          : 'Choose current members of the organization.';
    }
  }

  return problems;
}

const schemaProblems = (
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; code: string }>,
) =>
  problemsOf(
    issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      code: issue.code === 'custom' ? 'invalid' : issue.code,
    })),
  );

export type CheckpointCheck =
  | { kind: 'nothing' }
  | { kind: 'problems'; problems: CheckpointProblems }
  | { kind: 'create'; body: CreateCheckpointBody }
  | { kind: 'change'; body: UpdateCheckpointBody; next: CheckpointValues };

export function checkNewCheckpoint(values: CheckpointValues): CheckpointCheck {
  const result = createCheckpointBodySchema.safeParse({
    title: values.title,
    ...(values.dueDate === '' ? {} : { dueDate: values.dueDate }),
    ...(values.assigneeUserIds.length === 0
      ? {}
      : { assigneeUserIds: values.assigneeUserIds }),
  });

  return result.success
    ? { kind: 'create', body: result.data }
    : { kind: 'problems', problems: schemaProblems(result.error.issues) };
}

const sameMembers = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** Only what differs from the values the form started with is sent. */
export function checkCheckpointChanges(
  initial: CheckpointValues,
  current: CheckpointValues,
): CheckpointCheck {
  const body: Record<string, unknown> = {};

  if (current.title.trim() !== initial.title) {
    body.title = current.title;
  }

  if (current.dueDate !== initial.dueDate) {
    body.dueDate = current.dueDate === '' ? null : current.dueDate;
  }

  if (!sameMembers(initial.assigneeUserIds, current.assigneeUserIds)) {
    body.assigneeUserIds = current.assigneeUserIds;
  }

  if (Object.keys(body).length === 0) {
    return { kind: 'nothing' };
  }

  const result = updateCheckpointBodySchema.safeParse(body);

  return result.success
    ? {
        kind: 'change',
        body: result.data,
        next: { ...current, title: result.data.title ?? initial.title },
      }
    : { kind: 'problems', problems: schemaProblems(result.error.issues) };
}

export type CheckpointOutcome =
  | { kind: 'saved' }
  | { kind: 'signed_out' }
  | { kind: 'fields'; problems: CheckpointProblems }
  | { kind: 'failed'; failure: Failure };

/** What the answer to a create (`201`) or a change (`200`) means for the form. */
export async function checkpointOutcome(
  response: Response,
  savedStatus: 200 | 201,
): Promise<CheckpointOutcome> {
  if (response.status === 400) {
    const body = errorBodySchema.safeParse(
      await response.json().catch(() => undefined),
    );
    const problems = problemsOf(
      body.success ? (body.data.error.fields ?? []) : [],
    );

    return Object.keys(problems).length > 0
      ? { kind: 'fields', problems }
      : { kind: 'failed', failure: 'unavailable' };
  }

  const outcome = await outcomeFromResponse(response, savedStatus);

  // Only a `400` names fields, and that was handled above.
  return outcome.kind === 'fields'
    ? { kind: 'failed', failure: 'unavailable' }
    : outcome;
}
