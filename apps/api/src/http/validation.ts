import type { z } from 'zod';

import { validationFailed, type FieldIssue } from './errors.js';

/**
 * Turns zod issues into field issues. Only the path and the issue kind are
 * kept; zod's messages can quote the rejected value, which must not be echoed.
 */
export function fieldIssuesFromZod(error: z.ZodError): FieldIssue[] {
  const seen = new Set<string>();
  const issues: FieldIssue[] = [];

  for (const issue of error.issues) {
    const path = issue.path.length > 0 ? issue.path.map(String).join('.') : '$';
    // `custom` is whatever a refinement said; callers see it as plain invalid.
    const code = issue.code === 'custom' ? 'invalid' : issue.code;
    const key = `${path}\u0000${code}`;

    if (!seen.has(key)) {
      seen.add(key);
      issues.push({ path, code });
    }
  }

  return issues;
}

/**
 * Parses a request body or query with a zod schema. Returns the typed value
 * or throws `validation_failed` listing the invalid fields.
 */
export function parseRequest<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  message?: string,
): z.output<Schema> {
  const result = schema.safeParse(value);

  if (!result.success) {
    throw validationFailed(fieldIssuesFromZod(result.error), message);
  }

  return result.data;
}
