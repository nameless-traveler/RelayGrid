import {
  createDecisionBodySchema,
  createReadinessCheckBodySchema,
  errorBodySchema,
  maxCheckpointTitleLength,
  maxTestedNoteLength,
  maxTestedVersionLength,
  readinessResultBodySchema,
  updateDecisionBodySchema,
  updateReadinessCheckBodySchema,
} from '@relaygrid/contracts';

import { outcomeFromResponse, type Failure } from './initiative-form';

/** What the form of a check or a decision holds. Empty means none. */
export interface RecordValues {
  title: string;
  ownerUserId: string;
  /** Decisions only. */
  dueDate: string;
}

export const emptyRecord: RecordValues = {
  title: '',
  ownerUserId: '',
  dueDate: '',
};

export type RecordType = 'check' | 'decision';

/** Text is chosen from a code, never from the server's message (ADR 0007). */
export interface RecordProblems {
  title?: string | undefined;
  ownerUserId?: string | undefined;
  dueDate?: string | undefined;
}

const titleTexts: Record<string, string> = {
  too_small: 'Enter a title.',
  invalid_type: 'Enter a title.',
  too_big: `Use ${maxCheckpointTitleLength} characters or fewer.`,
  invalid: 'Use one line of text, without control characters.',
};

function problemsOf(
  issues: ReadonlyArray<{ path: string; code: string }>,
): RecordProblems {
  const problems: RecordProblems = {};

  for (const { path, code } of issues) {
    if (path === 'title') {
      problems.title ??= titleTexts[code] ?? 'Check the title and try again.';
    } else if (path === 'ownerUserId') {
      problems.ownerUserId ??= 'Choose a current member of the organization.';
    } else if (path === 'dueDate') {
      problems.dueDate ??= 'Check the date and try again.';
    }
  }

  return problems;
}

export type RecordCheck =
  | { kind: 'nothing' }
  | { kind: 'problems'; problems: RecordProblems }
  | { kind: 'send'; body: object };

const schemas = {
  check: {
    create: createReadinessCheckBodySchema,
    update: updateReadinessCheckBodySchema,
  },
  decision: {
    create: createDecisionBodySchema,
    update: updateDecisionBodySchema,
  },
};

/** A new record sends what was filled in; a change sends only what differs. */
export function checkRecord(
  type: RecordType,
  initial: RecordValues | undefined,
  values: RecordValues,
): RecordCheck {
  const body: Record<string, string | null> = {};
  const from = initial ?? emptyRecord;

  if (initial === undefined || values.title.trim() !== from.title) {
    body.title = values.title;
  }

  if (values.ownerUserId !== from.ownerUserId) {
    body.ownerUserId = values.ownerUserId === '' ? null : values.ownerUserId;
  }

  if (values.dueDate !== from.dueDate) {
    body.dueDate = values.dueDate === '' ? null : values.dueDate;
  }

  if (Object.keys(body).length === 0) {
    return { kind: 'nothing' };
  }

  const schema = schemas[type][initial === undefined ? 'create' : 'update'];
  const result = schema.safeParse(body);

  return result.success
    ? { kind: 'send', body: result.data }
    : {
        kind: 'problems',
        problems: problemsOf(
          result.error.issues.map((issue) => ({
            path: issue.path.map(String).join('.'),
            code: issue.code === 'custom' ? 'invalid' : issue.code,
          })),
        ),
      };
}

export type RecordOutcome =
  | { kind: 'saved' }
  | { kind: 'signed_out' }
  | { kind: 'fields'; problems: RecordProblems }
  | { kind: 'failed'; failure: Failure };

/** What the answer to a create (`201`) or a change (`200`) means for the form. */
export async function recordOutcome(
  response: Response,
  savedStatus: 200 | 201,
): Promise<RecordOutcome> {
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

/** What was tested, as typed. Empty means not said. */
export interface EvidenceValues {
  testedVersion: string;
  testedNote: string;
}

export const emptyEvidence: EvidenceValues = {
  testedVersion: '',
  testedNote: '',
};

export type EvidenceCheck =
  | { kind: 'problems'; problems: Partial<EvidenceValues> }
  | { kind: 'send'; body: object };

const evidenceLimits = {
  testedVersion: maxTestedVersionLength,
  testedNote: maxTestedNoteLength,
};

/** What a pass or a fail sends: the version, and the note when there is one. */
export function checkEvidence(values: EvidenceValues): EvidenceCheck {
  const filled = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value.trim() !== ''),
  );
  const result = readinessResultBodySchema.safeParse(filled);

  if (result.success) {
    return { kind: 'send', body: result.data };
  }

  const problems: Partial<EvidenceValues> = {};

  for (const issue of result.error.issues) {
    const field = issue.path[0] as keyof EvidenceValues;
    problems[field] ??=
      filled[field] === undefined
        ? 'Enter the version or commit that was tested.'
        : issue.code === 'too_big'
          ? `Use ${evidenceLimits[field]} characters or fewer.`
          : 'Use one line of text, without control characters.';
  }

  return { kind: 'problems', problems };
}
