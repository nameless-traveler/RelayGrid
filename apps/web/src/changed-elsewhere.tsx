'use client';

import { Button } from '@relaygrid/design-system';
import { useEffect, useRef, type ReactNode } from 'react';

/**
 * What a member is told when someone else changed what they were changing:
 * that nothing happened, what is there now, whom to ask, and the choices. It
 * takes focus each time `about` is new, and the choices follow it.
 */
export function ChangedElsewhere({
  about,
  summary,
  lines = [],
  children,
}: {
  about: unknown;
  summary: string;
  lines?: readonly string[];
  /** The buttons that choose. */
  children: ReactNode;
}) {
  const alert = useRef<HTMLDivElement>(null);

  useEffect(() => {
    alert.current?.focus();
  }, [about]);

  return (
    <div className="changed-elsewhere">
      <div role="alert" tabIndex={-1} ref={alert}>
        <p>{summary}</p>
        {lines.length === 0 ? null : (
          <ul>
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        <p>
          If you did not expect that, check with another owner or operator
          before you choose.
        </p>
      </div>
      <div className="checkpoint-commands">{children}</div>
    </div>
  );
}

/** The warning of a save that clashed: keep your values, or take theirs. */
export function SaveClash({
  about,
  lines,
  onKeepMine,
  onUseTheirs,
}: {
  about: unknown;
  lines: readonly string[];
  onKeepMine: () => void;
  onUseTheirs: () => void;
}) {
  return (
    <ChangedElsewhere
      about={about}
      summary="Someone else changed this while you were editing, so nothing was saved."
      lines={lines}
    >
      <Button type="button" onClick={onKeepMine}>
        Save mine
      </Button>
      <Button type="button" onClick={onUseTheirs}>
        Use theirs
      </Button>
    </ChangedElsewhere>
  );
}
