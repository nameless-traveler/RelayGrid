/**
 * Two people editing the same record. A caller may say what each value was when
 * they read it; a change to a field that someone else has changed since is then
 * refused, and nothing is written. Call these with the row locked.
 */

/** An id in one spelling, so that two ways of writing it are not a change. */
export const oneSpelling = <Value>(id: Value): Value =>
  (typeof id === 'string' ? id.toLowerCase() : id) as Value;

/**
 * The fields in `changes` that are now neither what the caller read nor what
 * they want: someone else changed them in between.
 */
export function changedElsewhere<Field extends string>(
  current: Readonly<Record<Field, unknown>>,
  changes: Readonly<Partial<Record<Field, unknown>>>,
  expected: Readonly<Partial<Record<Field, unknown>>> | undefined,
  fields: readonly Field[],
): Field[] {
  return fields.filter(
    (field) =>
      changes[field] !== undefined &&
      expected?.[field] !== undefined &&
      current[field] !== expected[field] &&
      current[field] !== changes[field],
  );
}

/**
 * What the caller ticked and unticked, from the list they read, applied to the
 * list as it is now. A person is in or out, so two people's ticks never clash.
 * The ids are compared as given: pass them in one spelling.
 */
export function mergedAssignees(
  current: readonly string[],
  wanted: readonly string[],
  expected: readonly string[],
): string[] {
  const ticked = wanted.filter((id) => !expected.includes(id));
  const unticked = expected.filter((id) => !wanted.includes(id));

  return [
    ...new Set([...current.filter((id) => !unticked.includes(id)), ...ticked]),
  ].sort();
}
