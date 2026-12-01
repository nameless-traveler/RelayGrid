import type { z } from 'zod';

export type EnvironmentValues = Record<string, string | undefined>;

export class EnvironmentValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid environment configuration:\n${issues.join('\n')}`);
    this.name = 'EnvironmentValidationError';
    this.issues = issues;
  }
}

function formatIssue(issue: z.ZodIssue): string {
  const name = issue.path.join('.') || 'environment';

  return `- ${name}: ${issue.message}`;
}

export function parseEnvironment<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  environment: EnvironmentValues,
): z.infer<TSchema> {
  const result = schema.safeParse(environment);

  if (!result.success) {
    throw new EnvironmentValidationError(result.error.issues.map(formatIssue));
  }

  return result.data;
}
