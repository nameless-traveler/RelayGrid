// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const send = vi.fn<(url: string) => Promise<Response>>();

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { LiveUpdates } from './live-updates';

class FakeSource extends EventTarget {
  static readonly CLOSED = 2;
  static opened: FakeSource[] = [];
  readyState = 1;
  close = vi.fn(() => {
    this.readyState = FakeSource.CLOSED;
  });
  constructor(readonly url: string) {
    super();
    FakeSource.opened.push(this);
  }
  version(data: string) {
    this.dispatchEvent(new MessageEvent('version', { data }));
  }
}

let root: Root;
let visibility: DocumentVisibilityState;

const latest = () => FakeSource.opened.at(-1)!;
const show = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(async () => {
  (globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', FakeSource);
  send.mockReset();
  send.mockResolvedValue(new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', send);
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility,
  );
  FakeSource.opened = [];
  router.refresh.mockClear();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<LiveUpdates orgSlug="acme" />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LiveUpdates', () => {
  it('reads the page again when the value differs, not on the first', () => {
    expect(latest().url).toBe('/v1/orgs/acme/changes');

    latest().version('a');
    latest().version('a');
    expect(router.refresh).not.toHaveBeenCalled();

    latest().version('b');
    expect(router.refresh).toHaveBeenCalledOnce();
  });

  it('listens only while visible, and notices what it missed', () => {
    latest().version('a');
    show('hidden');
    expect(latest().close).toHaveBeenCalled();
    expect(FakeSource.opened).toHaveLength(1);

    show('visible');
    latest().version('b');

    expect(FakeSource.opened).toHaveLength(2);
    expect(router.refresh).toHaveBeenCalledOnce();
  });

  it('connects again later after an error answer', () => {
    // A dropped connection the browser retries itself.
    latest().readyState = 0;
    latest().dispatchEvent(new Event('error'));
    vi.advanceTimersByTime(30_000);
    expect(FakeSource.opened).toHaveLength(1);

    latest().readyState = FakeSource.CLOSED;
    latest().dispatchEvent(new Event('error'));
    vi.advanceTimersByTime(30_000);

    expect(FakeSource.opened).toHaveLength(2);
  });

  it('reads the page again at once when the membership has ended, and stops', () => {
    latest().dispatchEvent(new MessageEvent('gone', { data: '1' }));

    expect(router.refresh).toHaveBeenCalledOnce();
    expect(latest().close).toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(FakeSource.opened).toHaveLength(1);
  });

  /** An error the browser does not retry, then what the API answers. */
  async function refusedWith(answer: () => Promise<Response>) {
    send.mockImplementation(answer);
    latest().readyState = FakeSource.CLOSED;
    await act(async () => latest().dispatchEvent(new Event('error')));
  }

  it.each([401, 404])(
    'reads the page again when the organization now answers %i',
    async (status) => {
      await refusedWith(() => Promise.resolve(new Response('{}', { status })));

      expect(send).toHaveBeenCalledWith('/v1/orgs/acme');
      expect(router.refresh).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [
      'the organization still answers',
      () => Promise.resolve(new Response('{}')),
    ],
    ['the API fails', () => Promise.resolve(new Response('', { status: 500 }))],
    ['nothing answers', () => Promise.reject(new Error('offline'))],
  ])('leaves the page alone when %s', async (_case, answer) => {
    await refusedWith(answer);

    expect(router.refresh).not.toHaveBeenCalled();
  });
});
