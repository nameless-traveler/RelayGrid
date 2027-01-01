/*
 * Two people editing one record. A save says what each value was made from, the
 * API refuses a change to a value that someone else has changed since, and the
 * member chooses between the two.
 */
import { errorBodySchema } from '@relaygrid/contracts';
import { useState, type SetStateAction } from 'react';

/** What each value sent was made from, as the API writes it: empty is null. */
export function withExpected(body: object, saved: object): object {
  const before = saved as Record<string, unknown>;

  return {
    ...body,
    expected: Object.fromEntries(
      Object.keys(body).map((key) => [
        key,
        before[key] === '' ? null : before[key],
      ]),
    ),
  };
}

/** The record under `key` in an answer, or undefined when there is none. */
export async function recordIn(
  response: Response,
  key: string,
): Promise<Record<string, unknown> | undefined> {
  const body = (await response.json().catch(() => undefined)) as
    Record<string, unknown> | undefined;
  const record = body?.[key];

  return typeof record === 'object' && record !== null
    ? (record as Record<string, unknown>)
    : undefined;
}

/** A record of the API as a form holds it: the form's fields, null as empty. */
export function formValues<Values extends object>(
  form: Values,
  record: Record<string, unknown>,
): Values {
  return Object.fromEntries(
    Object.keys(form).map((key) => [key, record[key] ?? '']),
  ) as Values;
}

/**
 * The values that clash when an answer says someone else changed the record,
 * or undefined for any other answer.
 */
export async function clashingFields(
  response: Response,
): Promise<string[] | undefined> {
  if (response.status !== 409) return undefined;

  const body = errorBodySchema.safeParse(
    await response.json().catch(() => undefined),
  );

  return body.success && body.data.error.code === 'changed_elsewhere'
    ? (body.data.error.fields ?? []).map((field) => field.path)
    : undefined;
}

export interface Conflict<Values> {
  /** The fields both changed. */
  readonly fields: readonly (keyof Values)[];
  /** The record as it is now. */
  readonly theirs: Values;
}

/**
 * After a save: undefined when it was not refused for someone else's change,
 * `unreadable` when it was and the record could not be read to show theirs.
 */
export async function readConflict<Values extends object>(
  response: Response,
  url: string,
  key: string,
  form: Values,
): Promise<Conflict<Values> | 'unreadable' | undefined> {
  const fields = await clashingFields(response);

  if (fields === undefined) return undefined;

  const latest = await fetch(url);
  const record = latest.ok ? await recordIn(latest, key) : undefined;

  return record === undefined
    ? 'unreadable'
    : {
        fields: fields as (keyof Values)[],
        theirs: formValues(form, record),
      };
}

/** The choice between the two values, for a form built on `useEditedRecord`. */
export function useConflict<Values extends object>({
  server,
  saved,
  setSaved,
  setValues,
}: {
  /** The record as the page last read it. */
  server: Values;
  saved: Values;
  setSaved: (saved: Values) => void;
  setValues: (next: SetStateAction<Values>) => void;
}) {
  const [conflict, setShown] = useState<Conflict<Values>>();
  // What the page has read anew since the warning appeared.
  const [read, setRead] = useState(server);
  const [newer, setNewer] = useState<Partial<Values>>({});
  const changed = (Object.keys(server) as (keyof Values)[]).filter(
    (field) => JSON.stringify(server[field]) !== JSON.stringify(read[field]),
  );

  if (changed.length > 0) {
    const latest = Object.fromEntries(
      changed.map((field) => [field, server[field]]),
    ) as Partial<Values>;

    setRead(server);
    setNewer((before) => ({ ...before, ...latest }));
  }

  function setConflict(next: Conflict<Values> | undefined) {
    setNewer({});
    setShown(next);
  }

  /** Their values for the clashing fields, as the warning shows them. */
  const theirs = () =>
    Object.fromEntries(
      (conflict?.fields ?? []).map((field) => [field, conflict!.theirs[field]]),
    ) as Partial<Values>;

  /** What to save over theirs: the form's changes, now made from their values. */
  function keepMine(): Values {
    const baseline = { ...saved, ...theirs() };

    setSaved(baseline);
    setConflict(undefined);

    return baseline;
  }

  /**
   * Their values go into the form, the newest the page has read; the member's
   * other changes stay.
   */
  function takeTheirs() {
    const picked = { ...theirs() };

    for (const field of conflict?.fields ?? []) {
      if (field in newer) picked[field] = newer[field];
    }

    setSaved({ ...saved, ...picked });
    setValues((current) => ({ ...current, ...picked }));
    setConflict(undefined);
  }

  return { conflict, setConflict, keepMine, takeTheirs };
}

/** One line for each clash: the input's label and their value in words. */
export function theirLines<Values extends object>(
  { fields, theirs }: Conflict<Values>,
  describe: {
    readonly [Field in keyof Values]?: {
      readonly label: string;
      readonly text?: (value: Values[Field]) => string;
    };
  },
): string[] {
  return fields.map((field) => {
    const { label, text } = describe[field]!;
    const value = theirs[field];
    const words = text
      ? text(value)
      : value === ''
        ? 'not set'
        : `“${String(value)}”`;

    return `${label} is now ${words}.`;
  });
}

/** A date as theirs: the day, or that there is none. */
export const dateWords = (date: string) => (date === '' ? 'not set' : date);

/** An owner as theirs, by the name the form lists them with. */
export const ownerWords =
  (members: readonly { userId: string; label: string }[]) =>
  (userId: string) =>
    userId === ''
      ? 'no one'
      : (members.find((member) => member.userId === userId)?.label ??
        'a former member');

export const usedTheirs =
  'Their values are in the form. Nothing is saved until you press Save changes.';
