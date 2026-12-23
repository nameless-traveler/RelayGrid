'use client';

import { Button, FormError } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type Ref,
} from 'react';

import type { DependencyDirection } from '../../../../../../../../../checkpoint-shared';
import {
  dependencyBody,
  fetchChoices,
  refusalText,
  type Choice,
  type ChoiceKind,
} from '../../../../../../../../../dependency-form';
import {
  failureText,
  outcomeFromResponse,
} from '../../../../../../../../../initiative-form';

/**
 * The choices at an address, read when it changes; none without one. `loading`
 * until that address has answered.
 */
function useChoices(url: string | undefined, kind: ChoiceKind) {
  const [read, setRead] = useState<{
    url: string;
    choices?: Choice[] | undefined;
  }>();

  useEffect(() => {
    if (url === undefined) {
      return;
    }

    let current = true;

    fetchChoices(url, kind).then(
      (choices) => current && setRead({ url, choices }),
      () => current && setRead({ url }),
    );

    // An answer that arrives after the selection moved on is dropped.
    return () => {
      current = false;
    };
  }, [url, kind]);

  const answered = read !== undefined && read.url === url;

  return {
    choices: (answered ? read.choices : undefined) ?? [],
    loading: url !== undefined && !answered,
    failed: answered && read.choices === undefined,
  };
}

function Select({
  label,
  value,
  onChange,
  choices,
  placeholder,
  selectRef,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  choices: readonly Choice[];
  /** The text of the empty choice; without it there is none. */
  placeholder?: string | undefined;
  selectRef?: Ref<HTMLSelectElement>;
}) {
  const id = useId();

  return (
    <div className="dependency-field">
      <label htmlFor={id}>{label}</label>
      <select
        className="rg-input"
        id={id}
        ref={selectRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {placeholder === undefined ? null : (
          <option value="">{placeholder}</option>
        )}
        {choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.label}
          </option>
        ))}
      </select>
    </div>
  );
}

const placeholder = ({ loading }: { loading: boolean }) =>
  loading ? 'Loading…' : 'Choose…';

const directions = [
  { id: 'blocked_by', label: 'This checkpoint is blocked by' },
  { id: 'blocks', label: 'This checkpoint blocks' },
];

/**
 * Adds a dependency of the checkpoint of the page. The other checkpoint is
 * picked by initiative and workstream, starting at this one's, and nothing is
 * read until the form is opened. The API refuses a duplicate or a loop.
 */
export function AddDependency({
  slug,
  checkpointId,
  start,
}: {
  slug: string;
  checkpointId: string;
  start: { initiativeId: string; workstreamId: string };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<DependencyDirection>('blocked_by');
  const [initiativeId, setInitiativeId] = useState(start.initiativeId);
  const [workstreamId, setWorkstreamId] = useState(start.workstreamId);
  const [otherId, setOtherId] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const first = useRef<HTMLSelectElement>(null);
  const other = useRef<HTMLSelectElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  const organization = `/v1/orgs/${encodeURIComponent(slug)}`;
  const initiatives = useChoices(
    open ? `${organization}/initiatives` : undefined,
    'initiative',
  );
  const workstreamsUrl =
    open && initiativeId !== ''
      ? `${organization}/initiatives/${encodeURIComponent(initiativeId)}/workstreams`
      : undefined;
  const workstreams = useChoices(workstreamsUrl, 'workstream');
  const checkpoints = useChoices(
    workstreamsUrl !== undefined && workstreamId !== ''
      ? `${workstreamsUrl}/${encodeURIComponent(workstreamId)}/checkpoints`
      : undefined,
    'checkpoint',
  );
  const unread = initiatives.failed || workstreams.failed || checkpoints.failed;

  useEffect(() => {
    if (problem !== undefined) {
      alert.current?.focus();
    } else if (notice !== undefined) {
      status.current?.focus();
    }
  }, [problem, notice]);

  // The button that opened the form is gone, so its first field takes focus.
  useEffect(() => {
    if (open) {
      first.current?.focus();
    }
  }, [open]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) {
      return;
    }

    setNotice(undefined);
    setProblem(undefined);

    if (otherId === '') {
      setProblem('Choose a checkpoint.');
      other.current?.focus();
      return;
    }

    setSending(true);

    try {
      const response = await fetch(`${organization}/dependencies`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(dependencyBody(direction, checkpointId, otherId)),
      });
      const refusal =
        response.status === 400 ? await refusalText(response) : undefined;

      if (refusal !== undefined) {
        setProblem(refusal);
      } else if (response.status === 404) {
        setProblem('That checkpoint no longer exists. Choose another.');
      } else {
        const outcome =
          response.status === 400
            ? undefined
            : await outcomeFromResponse(response, 201);

        if (outcome?.kind === 'saved') {
          setOtherId('');
          setNotice('Dependency added.');
          router.refresh();
        } else if (outcome?.kind === 'signed_out') {
          router.replace('/sign-in');
        } else {
          setProblem(
            failureText(
              outcome?.kind === 'failed' ? outcome.failure : 'unavailable',
            ),
          );
        }
      }
    } catch {
      setProblem(failureText('unavailable'));
    } finally {
      setSending(false);
    }
  }

  if (!open) {
    return (
      <p>
        <Button type="button" onClick={() => setOpen(true)}>
          Add a dependency
        </Button>
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Add a dependency">
      <Select
        label="Relation"
        selectRef={first}
        value={direction}
        choices={directions}
        onChange={(value) => setDirection(value as DependencyDirection)}
      />
      <Select
        label="Initiative"
        value={initiativeId}
        choices={initiatives.choices}
        placeholder={placeholder(initiatives)}
        onChange={(value) => {
          setInitiativeId(value);
          setWorkstreamId('');
          setOtherId('');
        }}
      />
      <Select
        label="Workstream"
        value={workstreamId}
        choices={workstreams.choices}
        placeholder={placeholder(workstreams)}
        onChange={(value) => {
          setWorkstreamId(value);
          setOtherId('');
        }}
      />
      <Select
        label="Checkpoint"
        selectRef={other}
        value={otherId}
        choices={checkpoints.choices.filter(
          (choice) => choice.id !== checkpointId,
        )}
        placeholder={placeholder(checkpoints)}
        onChange={setOtherId}
      />
      {unread ? (
        <FormError>
          The list could not be read. Reload the page and try again.
        </FormError>
      ) : null}
      {problem !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {problem}
        </FormError>
      ) : null}
      {/* Always present, so a screen reader hears the text when it is put in. */}
      <p role="status" tabIndex={-1} ref={status}>
        {notice}
      </p>
      <Button type="submit">{sending ? 'Adding…' : 'Add dependency'}</Button>
    </form>
  );
}
