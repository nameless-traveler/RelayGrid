import {
  createOrganizationBodySchema,
  errorBodySchema,
  type CreateOrganizationBody,
} from '@relaygrid/contracts';

/** What the create form can show next to a field. Text is chosen from a code, never from the server's message (ADR 0007). */
export interface FieldProblems {
  name?: string | undefined;
  slug?: string | undefined;
}

export type Failure = 'too_many_requests' | 'unavailable';

const nameTexts: Record<string, string> = {
  too_small: 'Enter a name for your organization.',
  invalid_type: 'Enter a name for your organization.',
  too_big: 'Use 100 characters or fewer.',
  invalid: 'Use one line of plain text, without invisible characters.',
};

const slugTexts: Record<string, string> = {
  invalid_format:
    'Use lowercase letters, numbers, and single hyphens, like acme-delivery.',
  too_big: 'Use 63 characters or fewer.',
  invalid: 'That slug is reserved. Choose another.',
  slug_taken: 'That slug is already in use. Choose another.',
};

const failureTexts: Record<Failure, string> = {
  too_many_requests: 'Too many attempts. Wait a minute, then try again.',
  unavailable:
    'We could not create the organization. Check your connection and try again.',
};

export function failureText(failure: Failure): string {
  return failureTexts[failure];
}

/**
 * Field problems from `fields[]` of a `validation_failed` error, or from the
 * same schema run in the browser. Only `name` and `slug` have an input; the
 * first issue of a field decides its text, and an unknown code gets a general
 * one for that field.
 */
export function fieldProblemsFromIssues(
  issues: ReadonlyArray<{ path: string; code: string }>,
): FieldProblems {
  const problems: FieldProblems = {};

  for (const { path, code } of issues) {
    if (path === 'name' && problems.name === undefined) {
      problems.name = nameTexts[code] ?? 'Check the name and try again.';
    } else if (path === 'slug' && problems.slug === undefined) {
      problems.slug = slugTexts[code] ?? 'Check the slug and try again.';
    }
  }

  return problems;
}

/** The same rules as the API's, run before anything is sent. */
export function checkOrganization(
  name: string,
  slug: string,
): { value: CreateOrganizationBody } | { problems: FieldProblems } {
  const result = createOrganizationBodySchema.safeParse({ name, slug });

  if (result.success) {
    return { value: result.data };
  }

  return {
    problems: fieldProblemsFromIssues(
      result.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        // The API reports a refinement (the reserved slugs) as `invalid`.
        code: issue.code === 'custom' ? 'invalid' : issue.code,
      })),
    ),
  };
}

/** A slug to suggest for a name: lowercase letters and digits, single hyphens, at most 63 characters. */
export function slugFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, 63)
    .replace(/-$/, '');
}

export type Outcome =
  | { kind: 'created' }
  | { kind: 'signed_out' }
  | { kind: 'fields'; problems: FieldProblems }
  | { kind: 'failed'; failure: Failure };

/** What the answer to `POST /v1/orgs` means for the form. */
export async function outcomeFromResponse(
  response: Response,
): Promise<Outcome> {
  if (response.status === 201) {
    return { kind: 'created' };
  }

  if (response.status === 401) {
    return { kind: 'signed_out' };
  }

  if (response.status === 429) {
    return { kind: 'failed', failure: 'too_many_requests' };
  }

  if (response.status === 400 || response.status === 409) {
    const body = errorBodySchema.safeParse(
      await response.json().catch(() => undefined),
    );

    if (body.success) {
      const { code, fields = [] } = body.data.error;
      const problems = fieldProblemsFromIssues(
        code === 'slug_taken' ? [{ path: 'slug', code }] : fields,
      );

      if (problems.name !== undefined || problems.slug !== undefined) {
        return { kind: 'fields', problems };
      }
    }
  }

  return { kind: 'failed', failure: 'unavailable' };
}
