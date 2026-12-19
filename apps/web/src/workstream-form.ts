import {
  createWorkstreamBodySchema,
  updateWorkstreamBodySchema,
  type CreateWorkstreamBody,
  type UpdateWorkstreamBody,
} from '@relaygrid/contracts';

import {
  problemsFromSchemaIssues,
  type FieldProblems,
} from './initiative-form';
import type { Workstream } from './workstreams';

/** What the form holds: the text of each input. An empty owner is no owner. */
export interface WorkstreamValues {
  name: string;
  ownerUserId: string;
}

export const emptyWorkstream: WorkstreamValues = { name: '', ownerUserId: '' };

export function valuesOf(workstream: Workstream): WorkstreamValues {
  return {
    name: workstream.name,
    ownerUserId: workstream.ownerUserId ?? '',
  };
}

export type Check =
  | { kind: 'nothing' }
  | { kind: 'problems'; problems: FieldProblems }
  | { kind: 'create'; body: CreateWorkstreamBody }
  | { kind: 'change'; body: UpdateWorkstreamBody; next: WorkstreamValues };

/** What creating from the form would send: the name, and the owner when one is chosen. */
export function checkNewWorkstream(values: WorkstreamValues): Check {
  const result = createWorkstreamBodySchema.safeParse({
    name: values.name,
    ...(values.ownerUserId === '' ? {} : { ownerUserId: values.ownerUserId }),
  });

  return result.success
    ? { kind: 'create', body: result.data }
    : {
        kind: 'problems',
        problems: problemsFromSchemaIssues(result.error.issues, 'workstream'),
      };
}

/**
 * What saving the form would do to a workstream: only what differs from the
 * values the form started with is sent (the API refuses an empty change, and a
 * change to nothing is not worth a request). `next` is what the form holds once
 * the change is saved.
 */
export function checkWorkstreamChanges(
  initial: WorkstreamValues,
  current: WorkstreamValues,
): Check {
  const body: Record<string, string | null> = {};

  if (current.name.trim() !== initial.name) {
    body.name = current.name;
  }

  if (current.ownerUserId !== initial.ownerUserId) {
    body.ownerUserId = current.ownerUserId === '' ? null : current.ownerUserId;
  }

  if (Object.keys(body).length === 0) {
    return { kind: 'nothing' };
  }

  const result = updateWorkstreamBodySchema.safeParse(body);

  if (!result.success) {
    return {
      kind: 'problems',
      problems: problemsFromSchemaIssues(result.error.issues, 'workstream'),
    };
  }

  return {
    kind: 'change',
    body: result.data,
    next: { ...current, name: result.data.name ?? initial.name },
  };
}
