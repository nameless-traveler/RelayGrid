'use client';

import {
  attachmentDownloadResponseSchema,
  attachmentResponseSchema,
  attachmentUploadResponseSchema,
  maxAttachmentsPerCheckpoint,
  type Attachment,
} from '@relaygrid/contracts';
import { Button, FormError } from '@relaygrid/design-system';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import {
  acceptedFiles,
  checkFile,
  fileRulesText,
} from '../../../../../../../../../attachment-shared';

export interface FileItem {
  id: string;
  name: string;
  /** Only the uploader is given one that is not `ready`. */
  status: Attachment['status'];
  /** Size, date and, when the visitor may know, who added it. */
  facts: string;
}

const problems = {
  upload: 'We could not add the file. Check your connection and try again.',
  full: `A checkpoint holds at most ${maxAttachmentsPerCheckpoint} files. Uploads that did not finish count for 15 minutes.`,
  notAssigned: 'You can add files only to checkpoints assigned to you.',
  unsure:
    'We could not confirm the upload. Check the list before adding the file again.',
  tooMany: 'Too many attempts. Wait a minute, then try again.',
  gone: 'That file is no longer there.',
  download: 'We could not download the file. Try again.',
  remove: 'We could not delete the file. Try again.',
};

/** A refusal or failure, with the sentence to show for it. */
class Problem extends Error {}
/**
 * The files on a checkpoint. An upload is three steps: ask the API for an
 * address, send the file straight to storage, then confirm. After a step that
 * fails, or on leaving the page while the file is sending, the page tries to
 * give the reserved place back. With a virus scanner the file then waits for
 * its verdict; the page reads the list again by itself (`LiveUpdates`).
 */
export function CheckpointFiles({
  slug,
  checkpointId,
  files,
  canAdd,
  canDelete,
  virusScanning,
}: {
  slug: string;
  checkpointId: string;
  files: readonly FileItem[];
  canAdd: boolean;
  canDelete: boolean;
  virusScanning: boolean;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | undefined>();
  /** A scan that finished while the page was open. */
  const [news, setNews] = useState<string | undefined>();
  /** Files seen, or just sent, waiting for their scan. */
  const checking = useRef(new Set<string>());
  /** The file whose Delete button takes focus back after "Keep the file". */
  const kept = useRef<string | undefined>(undefined);
  /** The reservation of an upload that is still sending, to give up on leaving. */
  const sending = useRef<string | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const base = `/v1/orgs/${encodeURIComponent(slug)}`;

  useEffect(() => {
    if (failure !== undefined) {
      alert.current?.focus();
    } else if (notice !== undefined && !busy) {
      message.current?.focus();
    }
  }, [busy, failure, notice]);

  // Said aloud without moving focus: it arrives while the visitor does
  // something else.
  useEffect(() => {
    const settled = files.filter(
      (file) => file.status !== 'checking' && checking.current.has(file.id),
    );
    for (const file of files) {
      if (file.status === 'checking') checking.current.add(file.id);
      else checking.current.delete(file.id);
    }

    if (settled.length === 0) return;

    setNotice(undefined);
    setNews(
      settled
        .map((file) =>
          file.status === 'ready'
            ? `${file.name} passed the virus check and is added.`
            : `${file.name} was refused by the virus check.`,
        )
        .join(' '),
    );
  }, [files]);

  useEffect(() => {
    function release(event: PageTransitionEvent) {
      // A page the browser keeps (`persisted`) may carry on with the upload.
      if (sending.current !== undefined && !event.persisted) {
        // `keepalive` lets the request outlive the page.
        void fetch(`${sending.current}/cancel`, {
          method: 'POST',
          keepalive: true,
        });
      }
    }

    window.addEventListener('pagehide', release);
    return () => window.removeEventListener('pagehide', release);
  }, []);

  useEffect(() => {
    if (confirming !== undefined) {
      confirm.current?.focus();
    }
  }, [confirming]);

  /** Runs one action at a time and says how it ended. */
  async function act(fallback: string, action: () => Promise<void>) {
    if (busy) {
      return;
    }

    setBusy(true);
    setNotice(undefined);
    setNews(undefined);
    setFailure(undefined);

    try {
      await action();
    } catch (error) {
      setNotice(undefined);
      setFailure(error instanceof Problem ? error.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  /** Whether to go on: a signed-out visitor is sent to sign in instead. */
  function answered(
    response: Response,
    status: number,
    fallback: string,
  ): boolean {
    if (response.status === status) {
      return true;
    }

    if (response.status === 401) {
      router.replace('/sign-in');
      return false;
    }

    if (response.status === 404) {
      router.refresh();
      throw new Problem(problems.gone);
    }

    throw new Problem(
      response.status === 403
        ? problems.notAssigned
        : response.status === 409
          ? problems.full
          : response.status === 429
            ? problems.tooMany
            : fallback,
    );
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = input.current?.files?.[0];

    void act(problems.upload, async () => {
      if (file === undefined) {
        throw new Problem('Choose a file first.');
      }

      const checked = checkFile(file);

      if ('problem' in checked) {
        throw new Problem(checked.problem);
      }

      setNotice(`Adding ${file.name}…`);
      const started = await fetch(
        `${base}/checkpoints/${encodeURIComponent(checkpointId)}/attachments`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(checked.body),
        },
      );

      if (!answered(started, 201, problems.upload)) {
        return;
      }

      const { attachmentId, upload } = attachmentUploadResponseSchema.parse(
        await started.json(),
      );
      const attachment = `${base}/attachments/${attachmentId}`;
      let confirming = false;
      let status: Attachment['status'];
      sending.current = attachment;

      try {
        const sent = await fetch(upload.url, {
          method: 'PUT',
          headers: upload.headers,
          body: file,
        });

        if (!sent.ok) {
          throw new Problem(problems.upload);
        }

        confirming = true;
        // The file has arrived: from here, leaving must not give it up.
        sending.current = undefined;
        const completed = await fetch(`${attachment}/complete`, {
          method: 'POST',
          keepalive: true,
        });

        if (!answered(completed, 200, problems.upload)) {
          return;
        }

        ({ status } = attachmentResponseSchema.parse(
          await completed.json(),
        ).attachment);

        // Before the list is read again: the scan may be over by then.
        if (status === 'checking') checking.current.add(attachmentId);
      } catch (error) {
        // Best effort: an unconfirmed upload is given up in 15 minutes anyway.
        const cancelled = await fetch(`${attachment}/cancel`, {
          method: 'POST',
        }).catch(() => undefined);

        // The reply to `complete` can be lost after the file was saved. Only
        // a successful cancel shows that it was not.
        if (confirming && cancelled?.status !== 204) {
          router.refresh();
          throw new Problem(problems.unsure);
        }

        throw error;
      } finally {
        sending.current = undefined;
      }

      if (input.current) {
        input.current.value = '';
      }

      setNotice(
        status === 'checking'
          ? `${file.name} is being checked for viruses.`
          : `${file.name} is added.`,
      );
      router.refresh();
    });
  }

  function download(file: FileItem) {
    void act(problems.download, async () => {
      const response = await fetch(`${base}/attachments/${file.id}/download`);

      if (!answered(response, 200, problems.download)) {
        return;
      }

      const { url } = attachmentDownloadResponseSchema.parse(
        await response.json(),
      );
      // The store sends it as an attachment, so the page stays where it is.
      window.location.assign(url);
    });
  }

  /** Removes the visitor's own file that is being checked or was refused. */
  function discard(file: FileItem) {
    void act(problems.remove, async () => {
      const response = await fetch(`${base}/attachments/${file.id}/cancel`, {
        method: 'POST',
      });

      // Gone already, or it passed in the meantime: the list will say which.
      if (response.status === 404) {
        router.refresh();
        return;
      }

      if (!answered(response, 204, problems.remove)) {
        return;
      }

      setNotice(`${file.name} is removed.`);
      router.refresh();
    });
  }

  function remove(file: FileItem) {
    void act(problems.remove, async () => {
      const response = await fetch(`${base}/attachments/${file.id}`, {
        method: 'DELETE',
      });

      if (!answered(response, 204, problems.remove)) {
        return;
      }

      setConfirming(undefined);
      setNotice(`${file.name} is deleted.`);
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="files-heading">
      <h2 id="files-heading">Files</h2>
      {files.length === 0 ? (
        <p>There are no files yet.</p>
      ) : (
        <ul className="initiative-list">
          {files.map((file) => (
            <li key={file.id}>
              <p className="initiative-name">{file.name}</p>
              <p>{file.facts}</p>
              {file.status === 'checking' ? (
                <p>
                  Being checked for viruses. It can be downloaded once it
                  passes.
                </p>
              ) : null}
              {file.status === 'refused' ? (
                <p>
                  Refused: the virus check found a threat. Do not open your
                  copy.
                </p>
              ) : null}
              <div className="checkpoint-commands">
                {file.status !== 'ready' ? (
                  <Button
                    type="button"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => discard(file)}
                  >
                    Remove
                  </Button>
                ) : null}
                {file.status === 'ready' ? (
                  <Button
                    type="button"
                    aria-label={`Download ${file.name}`}
                    onClick={() => download(file)}
                  >
                    Download
                  </Button>
                ) : null}
                {file.status !== 'ready' || !canDelete ? null : confirming ===
                  file.id ? (
                  <>
                    <Button
                      ref={confirm}
                      type="button"
                      onClick={() => remove(file)}
                    >
                      Confirm delete
                    </Button>
                    <Button
                      type="button"
                      onClick={() => {
                        kept.current = file.id;
                        setConfirming(undefined);
                      }}
                    >
                      Keep the file
                    </Button>
                  </>
                ) : (
                  <Button
                    ref={(button) => {
                      if (button && kept.current === file.id) {
                        kept.current = undefined;
                        button.focus();
                      }
                    }}
                    type="button"
                    aria-label={`Delete ${file.name}`}
                    onClick={() => setConfirming(file.id)}
                  >
                    Delete
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {canAdd ? (
        <form onSubmit={add} noValidate>
          <p>
            <label htmlFor="new-file">Add a file</label>
          </p>
          <p id="file-rules">
            {fileRulesText}{' '}
            {virusScanning
              ? 'Files are checked for viruses before they are added.'
              : 'Files are not scanned for viruses.'}
          </p>
          <input
            id="new-file"
            type="file"
            ref={input}
            accept={acceptedFiles}
            aria-describedby="file-rules"
          />
          <p>
            <Button type="submit">Upload</Button>
          </p>
        </form>
      ) : null}
      {failure !== undefined ? (
        <FormError ref={alert} tabIndex={-1}>
          {failure}
        </FormError>
      ) : null}
      {/* Always present, so a screen reader hears the text when it is put in. */}
      <p role="status" tabIndex={-1} ref={message}>
        {notice}
      </p>
      <p aria-live="polite">{news}</p>
    </section>
  );
}
