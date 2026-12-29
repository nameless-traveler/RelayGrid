// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { CheckpointFiles } from './checkpoint-files';

const attachmentId = '22222222-2222-4222-8222-222222222222';
const files = [{ id: 'f1', name: 'berth.pdf', facts: '2 KB' }];
const api = '/v1/orgs/acme';
const started = {
  attachmentId,
  upload: {
    url: 'http://storage.test/up',
    headers: { 'content-type': 'text/plain' },
    expiresAt: '2026-12-27T00:05:00.000Z',
  },
};

const fetchMock = vi.fn<typeof fetch>();
const assign = vi.fn();

const answers = (...list: Array<[number, unknown?] | Error>) => {
  for (const answer of list) {
    if (answer instanceof Error) {
      fetchMock.mockRejectedValueOnce(answer);
    } else {
      const [status, body] = answer;
      fetchMock.mockResolvedValueOnce(
        new Response(body === undefined ? null : JSON.stringify(body), {
          status,
        }),
      );
    }
  }
};
const calls = () =>
  fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`);

function show(
  props: {
    canAdd?: boolean;
    canDelete?: boolean;
    virusScanning?: boolean;
  } = {},
) {
  render(
    <CheckpointFiles
      slug="acme"
      checkpointId="c1"
      files={files}
      canAdd={props.canAdd ?? true}
      canDelete={props.canDelete ?? true}
      virusScanning={props.virusScanning ?? false}
    />,
  );

  return userEvent.setup({ applyAccept: false });
}

const text = (name: string, body = 'ok') =>
  new File([body], name, { type: 'application/octet-stream' });

async function add(user: ReturnType<typeof show>, file?: File) {
  if (file) {
    await user.upload(screen.getByLabelText('Add a file'), file);
  }

  await user.click(screen.getByRole('button', { name: 'Upload' }));
}

const alerted = async () => (await screen.findByRole('alert')).textContent;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', { assign });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('CheckpointFiles', () => {
  it('asks for an address, sends the file to storage, and confirms', async () => {
    const user = show();
    const file = text('Run.TXT');
    answers([201, started], [200], [200, {}]);

    await add(user, file);

    expect(await screen.findByText('Run.TXT is added.')).toBeDefined();
    expect(calls()).toEqual([
      `POST ${api}/checkpoints/c1/attachments`,
      'PUT http://storage.test/up',
      `POST ${api}/attachments/${attachmentId}/complete`,
    ]);
    // The type comes from the name, not from what the browser guessed.
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({
      fileName: 'Run.TXT',
      contentType: 'text/plain',
      sizeBytes: 2,
    });
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({
      headers: started.upload.headers,
      body: file,
    });
    expect(router.refresh).toHaveBeenCalled();
  });

  it('lists the extensions for the file picker', () => {
    show();

    expect(screen.getByLabelText('Add a file').getAttribute('accept')).toBe(
      '.png,.jpg,.jpeg,.webp,.pdf,.txt,.log,.csv,.docx,.xlsx',
    );
  });

  it.each([
    ['nothing chosen', undefined, 'Choose a file first.'],
    ['a kind not taken', text('a.html'), 'That type of file cannot be added.'],
    [
      'a name with no dot',
      text('catalog'),
      'That type of file cannot be added.',
    ],
    ['an empty file', text('a.txt', ''), 'That file is empty.'],
    [
      'a file over the limit',
      text('a.txt', 'x'.repeat(10 * 1024 * 1024 + 1)),
      'Files can be 10 MB at most.',
    ],
    ['a name not taken', text('a\u202Etxt.txt'), 'That file name cannot be'],
  ])('refuses %s without a request', async (_, file, message) => {
    const user = show();

    await add(user, file);

    expect(await alerted()).toContain(message);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['the store refuses the file', [[403]] as const],
    ['the connection drops', [new Error('offline')] as const],
    ['the confirmation fails', [[200], [500]] as const],
  ])('gives the place back when %s', async (_, after) => {
    const user = show();
    answers([201, started]);
    answers(...(after as unknown as Parameters<typeof answers>));
    answers([204]);

    await add(user, text('a.txt'));

    expect(await alerted()).toContain('We could not add the file.');
    expect(calls().at(-1)).toBe(
      `POST ${api}/attachments/${attachmentId}/cancel`,
    );
  });

  it.each([
    ['the file turns out to be saved', [404]],
    ['the cancel cannot be sent either', new Error('offline')],
  ])(
    'does not say the upload failed when the reply to it is lost and %s',
    async (_, cancel) => {
      const user = show();
      answers([201, started], [200], new Error('offline'));
      answers(Array.isArray(cancel) ? [cancel[0]!] : cancel);

      await add(user, text('a.txt'));

      expect(await alerted()).toContain('Check the list before adding');
      expect(router.refresh).toHaveBeenCalled();
    },
  );

  it('gives the place back when the page is left while the file is sending', async () => {
    const user = show();
    const leave = (persisted: boolean) =>
      window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
    let arrive!: (response: Response) => void;
    answers([201, started]);
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        arrive = resolve;
      }),
    );
    answers([204], [200, {}]);

    await add(user, text('a.txt'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    leave(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    leave(false);

    expect(fetchMock.mock.calls[2]).toEqual([
      `${api}/attachments/${attachmentId}/cancel`,
      { method: 'POST', keepalive: true },
    ]);

    // Once the file has arrived, leaving no longer gives it up.
    arrive(new Response(null, { status: 200 }));
    expect(await screen.findByText('a.txt is added.')).toBeDefined();
    leave(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3]![1]).toMatchObject({ keepalive: true });
  });

  it.each([
    [true, 'Files are checked for viruses before they are added.'],
    [false, 'Files are not scanned for viruses.'],
  ])('says whether files are scanned (%s)', (virusScanning, sentence) => {
    show({ virusScanning });

    expect(screen.getByText(sentence, { exact: false })).toBeDefined();
  });

  it.each([
    [422, 'file_infected', 'found a threat in that file'],
    [503, 'scan_unavailable', 'could not check the file for viruses'],
  ])(
    'says why a file was refused with a %s, even when cancelling fails',
    async (status, code, message) => {
      const user = show({ virusScanning: true });
      const error = { code, message: 'server words', correlationId: 'c' };
      answers([201, started], [200], [status, { error }], new Error('offline'));

      await add(user, text('a.txt'));

      const shown = await alerted();
      expect(shown).toContain(message);
      expect(shown).not.toContain('server words');
      expect(calls()[3]).toBe(`POST ${api}/attachments/${attachmentId}/cancel`);
    },
  );

  it('still says what failed when cancelling fails too', async () => {
    const user = show();
    answers([201, started], new Error('offline'), new Error('offline'));

    await add(user, text('a.txt'));

    expect(await alerted()).toContain('We could not add the file.');
  });

  it.each([
    [403, 'only to checkpoints assigned to you'],
    [409, 'at most 20 files'],
    [429, 'Too many attempts.'],
    [500, 'We could not add the file.'],
  ])('explains a %s on asking to upload', async (status, message) => {
    const user = show();
    answers([status]);

    await add(user, text('a.txt'));

    expect(await alerted()).toContain(message);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['asking', [[401]] as const],
    ['confirming', [[201, started], [200], [401]] as const],
  ])('sends a signed-out visitor to sign in when %s', async (_, list) => {
    const user = show();
    answers(...(list as unknown as Parameters<typeof answers>));

    await add(user, text('a.txt'));

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/sign-in'),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('downloads through a fresh address', async () => {
    const user = show({ canAdd: false, canDelete: false });
    answers([
      200,
      {
        url: 'http://storage.test/down',
        expiresAt: '2026-12-27T00:05:00.000Z',
      },
    ]);

    expect(screen.queryByLabelText('Add a file')).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Download berth.pdf' }),
    );

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('http://storage.test/down'),
    );
    expect(calls()).toEqual([`GET ${api}/attachments/f1/download`]);
  });

  it('says when the file has gone, and reads the page again', async () => {
    const user = show();
    answers([404]);

    await user.click(
      screen.getByRole('button', { name: 'Download berth.pdf' }),
    );

    expect(await alerted()).toContain('That file is no longer there.');
    expect(router.refresh).toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('deletes only after a second press', async () => {
    const user = show();
    const press = (name: string) =>
      user.click(screen.getByRole('button', { name }));
    answers([204]);

    await press('Delete berth.pdf');
    await press('Keep the file');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Delete berth.pdf',
    );
    await press('Delete berth.pdf');
    expect(fetchMock).not.toHaveBeenCalled();
    await press('Confirm delete');

    expect(await screen.findByText('berth.pdf is deleted.')).toBeDefined();
    expect(calls()).toEqual([`DELETE ${api}/attachments/f1`]);
    expect(router.refresh).toHaveBeenCalled();
  });
});
