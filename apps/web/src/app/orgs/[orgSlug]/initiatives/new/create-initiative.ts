import {
  createInitiativeBodySchema,
  earliestInitiativeDate,
  errorBodySchema,
  latestInitiativeDate,
  maxInitiativeNameLength,
  type CreateInitiativeBody,
} from '@relaygrid/contracts';

/** What the form holds: the text of each input, as typed or chosen. An empty date is no date. */
export interface InitiativeFields {
  name: string;
  status: string;
  startDate: string;
  dueDate: string;
}

/** What the form can show next to an input. Text is chosen from a code, never from the server's message (ADR 0007). */
export interface FieldProblems {
  name?: string | undefined;
  startDate?: string | undefined;
  dueDate?: string | undefined;
}

export type Failure =
  'too_many_requests' | 'not_allowed' | 'not_found' | 'unavailable';

const nameTexts: Record<string, string> = {
  too_small: 'Enter a name for the initiative.',
  invalid_type: 'Enter a name for the initiative.',
  too_big: `Use ${maxInitiativeNameLength} characters or fewer.`,
  invalid: 'Use one line of text, without control characters.',
};

const dateText = `Enter a date from ${earliestInitiativeDate} to ${latestInitiativeDate}.`;

const dateTexts: Record<string, string> = {
  invalid_format: dateText,
  invalid_type: dateText,
  invalid: dateText,
};

const beforeStartText = 'The due date cannot be before the start date.';

const failureTexts: Record<Failure, string> = {
  too_many_requests: 'Too many attempts. Wait a minute, then try again.',
  not_allowed: 'Only owners and operators can create initiatives.',
  not_found: 'This organization is not available to you.',
  unavailable:
    'We could not create the initiative. Check your connection and try again.',
};

export function failureText(failure: Failure): string {
  return failureTexts[failure];
}

/**
 * Field problems from `fields[]` of a `validation_failed` error, or from the
 * same schema run in the browser. The first issue of a field decides its text,
 * and an unknown code gets a general one for that field. A path with no input
 * (the status is a list of valid choices) is left out.
 */
export function fieldProblemsFromIssues(
  issues: ReadonlyArray<{ path: string; code: string }>,
): FieldProblems {
  const problems: FieldProblems = {};

  for (const { path, code } of issues) {
    if (path === 'name' && problems.name === undefined) {
      problems.name = nameTexts[code] ?? 'Check the name and try again.';
    } else if (path === 'startDate' && problems.startDate === undefined) {
      problems.startDate = dateTexts[code] ?? 'Check the date and try again.';
    } else if (path === 'dueDate' && problems.dueDate === undefined) {
      problems.dueDate =
        code === 'before_start_date'
          ? beforeStartText
          : (dateTexts[code] ?? 'Check the date and try again.');
    }
  }

  return problems;
}

function hasProblems(problems: FieldProblems): boolean {
  return Object.values(problems).some((text) => text !== undefined);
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

export type Outcome =
  | { kind: 'created' }
  | { kind: 'signed_out' }
  | { kind: 'fields'; problems: FieldProblems }
  | { kind: 'failed'; failure: Failure };

/** What the answer to `POST /v1/orgs/:slug/initiatives` means for the form. */
export async function outcomeFromResponse(
  response: Response,
): Promise<Outcome> {
  switch (response.status) {
    case 201:
      return { kind: 'created' };
    case 401:
      return { kind: 'signed_out' };
    case 403:
      return { kind: 'failed', failure: 'not_allowed' };
    case 404:
      return { kind: 'failed', failure: 'not_found' };
    case 429:
      return { kind: 'failed', failure: 'too_many_requests' };
    case 400: {
      const body = errorBodySchema.safeParse(
        await response.json().catch(() => undefined),
      );

      if (body.success) {
        const problems = fieldProblemsFromIssues(body.data.error.fields ?? []);

        if (hasProblems(problems)) {
          return { kind: 'fields', problems };
        }
      }

      return { kind: 'failed', failure: 'unavailable' };
    }
    default:
      return { kind: 'failed', failure: 'unavailable' };
  }
}
