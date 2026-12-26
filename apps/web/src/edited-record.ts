import { useState, type SetStateAction } from 'react';

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * A form's values beside what was last saved. When the page is read again (see
 * `LiveUpdates`), each field the member has not touched takes the new value; a
 * changed one stays as typed.
 */
export function useEditedRecord<Values extends object>(server: Values) {
  const [state, setState] = useState({ server, saved: server, values: server });

  if (!same(state.server, server)) {
    const values = { ...state.values };

    for (const key of Object.keys(server) as (keyof Values)[]) {
      if (same(state.values[key], state.saved[key])) values[key] = server[key];
    }

    setState({ server, saved: server, values });
  }

  return {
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
