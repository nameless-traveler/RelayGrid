import { useState, type SetStateAction } from 'react';

const sameList = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((each) => b.includes(each));

/** A list is the same whatever its order: it names who is in it. */
const same = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b)
    ? sameList(a, b)
    : JSON.stringify(a) === JSON.stringify(b);

/**
 * A form's values beside what they were made from. When the page is read again
 * (see `LiveUpdates`), each field the member has not touched takes the new
 * value. A changed one stays as typed and keeps what it was changed from, so
 * that saving it can tell that someone else changed it too. In a list, their
 * additions and removals are applied beside the member's own.
 */
export function useEditedRecord<Values extends object>(server: Values) {
  const [state, setState] = useState({ server, saved: server, values: server });

  if (!same(state.server, server)) {
    const values = { ...state.values };
    const saved = { ...state.saved };

    for (const key of Object.keys(server) as (keyof Values)[]) {
      const mine = state.values[key];
      const was = state.saved[key];
      const now = server[key];

      if (same(mine, was) || same(mine, now)) {
        values[key] = now;
        saved[key] = now;
      } else if (
        Array.isArray(mine) &&
        Array.isArray(was) &&
        Array.isArray(now)
      ) {
        values[key] = [
          ...now.filter((each) => !was.includes(each) || mine.includes(each)),
          ...mine.filter((each) => !was.includes(each) && !now.includes(each)),
        ] as Values[keyof Values];
        saved[key] = now;
      }
    }

    setState({ server, saved, values });
  }

  return {
    server,
    saved: state.saved,
    values: state.values,
    setSaved: (saved: Values) => setState((current) => ({ ...current, saved })),
    setValues: (next: SetStateAction<Values>) =>
      setState((current) => ({
        ...current,
        values: typeof next === 'function' ? next(current.values) : next,
      })),
  };
}
