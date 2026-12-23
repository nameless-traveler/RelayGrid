import {
  checkpointPageSchema,
  errorBodySchema,
  initiativePageSchema,
  maxPageSize,
  workstreamPageSchema,
} from '@relaygrid/contracts';

import type { DependencyDirection } from './checkpoint-shared';

export interface Choice {
  id: string;
  label: string;
}

/** What can be chosen from, and how to read one page of each. */
const readers = {
  initiative: (body: unknown) => {
    const page = initiativePageSchema.parse(body);
    return {
      ...page,
      items: page.items.map(({ id, name }) => ({ id, label: name })),
    };
  },
  workstream: (body: unknown) => {
    const page = workstreamPageSchema.parse(body);
    return {
      ...page,
      items: page.items.map(({ id, name }) => ({ id, label: name })),
    };
  },
  checkpoint: (body: unknown) => {
    const page = checkpointPageSchema.parse(body);
    return {
      ...page,
      items: page.items.map(({ id, title }) => ({ id, label: title })),
    };
  },
};

export type ChoiceKind = keyof typeof readers;

/**
 * Every page of a list, read from the browser, as choices for a select. Throws
 * on any answer but success.
 */
export async function fetchChoices(
  url: string,
  kind: ChoiceKind,
): Promise<Choice[]> {
  const choices: Choice[] = [];
  let cursor: string | null = null;

  do {
    const response: Response = await fetch(
      `${url}?limit=${maxPageSize}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
    );

    if (!response.ok) {
      throw new Error(`The API answered ${response.status}`);
    }

    const page = readers[kind](await response.json());

    choices.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);

  return choices;
}

/** The body that adds the edge, seen from the checkpoint of the page. */
export function dependencyBody(
  direction: DependencyDirection,
  here: string,
  other: string,
) {
  return direction === 'blocked_by'
    ? { fromCheckpointId: other, toCheckpointId: here }
    : { fromCheckpointId: here, toCheckpointId: other };
}

const refusals: Record<string, string> = {
  self_dependency: 'A checkpoint cannot depend on itself.',
  duplicate_dependency: 'That dependency already exists.',
  would_create_cycle:
    'That would make a loop: the checkpoints would be waiting for each other.',
};

/** The text for a refused edge, chosen from the code of a `400`, or undefined. */
export async function refusalText(
  response: Response,
): Promise<string | undefined> {
  const body = errorBodySchema.safeParse(
    await response.json().catch(() => undefined),
  );
  const code = body.success ? body.data.error.fields?.[0]?.code : undefined;

  return code === undefined ? undefined : refusals[code];
}
