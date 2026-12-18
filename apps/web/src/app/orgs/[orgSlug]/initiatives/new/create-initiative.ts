import {
  createInitiativeBodySchema,
  type CreateInitiativeBody,
} from '@relaygrid/contracts';

import {
  beforeStartText,
  fieldProblemsFromIssues,
  hasProblems,
  type FieldProblems,
} from '../../../../../initiative-form';

/** What the form holds: the text of each input, as typed or chosen. An empty date is no date. */
export interface InitiativeFields {
  name: string;
  status: string;
  startDate: string;
  dueDate: string;
}

/**
 * The same rules as the API's, run before anything is sent: the contract's
 * schema, then the one rule it cannot hold, that a due date is not before the
 * start date. An empty date is left out of what is sent.
 */
export function checkInitiative(
  fields: InitiativeFields,
): { value: CreateInitiativeBody } | { problems: FieldProblems } {
  const result = createInitiativeBodySchema.safeParse({
    name: fields.name,
    status: fields.status,
    ...(fields.startDate === '' ? {} : { startDate: fields.startDate }),
    ...(fields.dueDate === '' ? {} : { dueDate: fields.dueDate }),
  });
  const problems = result.success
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
    fields.startDate !== '' &&
    fields.dueDate !== '' &&
    fields.dueDate < fields.startDate
  ) {
    problems.dueDate = beforeStartText;
  }

  return result.success && !hasProblems(problems)
    ? { value: result.data }
    : { problems };
}
