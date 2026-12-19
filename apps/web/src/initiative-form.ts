import {
  earliestInitiativeDate,
  errorBodySchema,
  latestInitiativeDate,
  maxInitiativeNameLength,
} from '@relaygrid/contracts';

/**
 * What the create and edit forms share: the words for each problem, and what
 * the API's answer to a save means for the form. Nothing here touches the API
 * or the session, so a client component can import it.
 */

/** What a form can show next to an input. Text is chosen from a code, never from the server's message (ADR 0007). */
export interface FieldProblems {
  name?: string | undefined;
  startDate?: string | undefined;
  dueDate?: string | undefined;
  ownerUserId?: string | undefined;
}

export type Failure =
  'too_many_requests' | 'not_allowed' | 'not_found' | 'unavailable';

/** What a form is for: only the name's words differ between them. */
export type Subject = 'initiative' | 'workstream';

const nameTexts = (subject: Subject): Record<string, string> => ({
  too_small: `Enter a name for the ${subject}.`,
  invalid_type: `Enter a name for the ${subject}.`,
  too_big: `Use ${maxInitiativeNameLength} characters or fewer.`,
  invalid: 'Use one line of text, without control characters.',
});

const dateText = `Enter a date from ${earliestInitiativeDate} to ${latestInitiativeDate}.`;

const dateTexts: Record<string, string> = {
  invalid_format: dateText,
  invalid_type: dateText,
  invalid: dateText,
};

export const beforeStartText = 'The due date cannot be before the start date.';

const failureTexts: Record<Failure, string> = {
  too_many_requests: 'Too many attempts. Wait a minute, then try again.',
  not_allowed: 'Only owners and operators can make this change.',
  not_found:
    'We could not find this. It may have been removed, or you may no longer be a member.',
  unavailable: 'We could not save this. Check your connection and try again.',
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
  subject: Subject = 'initiative',
): FieldProblems {
  const problems: FieldProblems = {};

  for (const { path, code } of issues) {
    if (path === 'name' && problems.name === undefined) {
      problems.name =
        nameTexts(subject)[code] ?? 'Check the name and try again.';
    } else if (path === 'startDate' && problems.startDate === undefined) {
      problems.startDate = dateTexts[code] ?? 'Check the date and try again.';
    } else if (path === 'dueDate' && problems.dueDate === undefined) {
      problems.dueDate =
        code === 'before_start_date'
          ? beforeStartText
          : (dateTexts[code] ?? 'Check the date and try again.');
    } else if (path === 'ownerUserId' && problems.ownerUserId === undefined) {
      problems.ownerUserId = 'Choose a current member of the organization.';
    }
  }

  return problems;
}

/**
 * The problems a contract schema found in the browser, worded like the API's
 * `fields[]`. The API reports a refinement (a control character, a date range)
 * as `invalid`, and so does this.
 */
export function problemsFromSchemaIssues(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; code: string }>,
  subject: Subject = 'initiative',
): FieldProblems {
  return fieldProblemsFromIssues(
    issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      code: issue.code === 'custom' ? 'invalid' : issue.code,
    })),
    subject,
  );
}

export function hasProblems(problems: FieldProblems): boolean {
  return Object.values(problems).some((text) => text !== undefined);
}

/** The input to focus first: the problems in the order the form shows its inputs. */
export function firstProblem(
  problems: FieldProblems,
): 'name' | 'startDate' | 'dueDate' | 'ownerUserId' | undefined {
  return (['name', 'startDate', 'dueDate', 'ownerUserId'] as const).find(
    (field) => problems[field] !== undefined,
  );
}

export type Outcome =
  | { kind: 'saved' }
  | { kind: 'signed_out' }
  | { kind: 'fields'; problems: FieldProblems }
  | { kind: 'failed'; failure: Failure };

/** What the answer to a create (`201`) or a change (`200`) means for the form. */
export async function outcomeFromResponse(
  response: Response,
  savedStatus: 200 | 201,
  subject: Subject = 'initiative',
): Promise<Outcome> {
  if (response.status === savedStatus) {
    return { kind: 'saved' };
  }

  switch (response.status) {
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
        const problems = fieldProblemsFromIssues(
          body.data.error.fields ?? [],
          subject,
        );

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
