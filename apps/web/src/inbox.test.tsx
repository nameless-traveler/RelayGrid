// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { InboxList, NotificationChoicesForm } from './inbox';
import type { Notification } from './notifications';

const note = (
  id: string,
  change: Partial<Notification> = {},
): Notification => ({
  id,
  reason: 'assigned',
  eventType: 'checkpoint.updated',
  subject: {
    kind: 'checkpoint',
    id: 'c1',
    title: 'Test login',
    place: { initiativeId: 'i1', workstreamId: 'w1', checkpointId: 'c1' },
  },
  createdAt: '2026-12-26T05:30:00.000Z',
  readAt: null,
  ...change,
});

let container: HTMLElement;
let root: Root;
const send = vi.fn();

beforeEach(() => {
  (globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  vi.stubGlobal('fetch', send);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  send.mockReset();
  router.refresh.mockReset();
  router.replace.mockReset();
});

const render = (node: React.ReactNode) => act(async () => root.render(node));

const press = (name: string) =>
  act(async () => {
    [...container.querySelectorAll('button')]
      .find((one) => one.textContent === name)!
      .click();
  });

describe('InboxList', () => {
  const inbox = {
    items: [
      note('n1'),
      note('n2', {
        reason: 'owner',
        eventType: 'decision.deleted',
        subject: { kind: 'decision', id: 'd1', title: 'Ship it', place: null },
        readAt: '2026-12-26T06:00:00.000Z',
      }),
    ],
    nextCursor: null,
    unread: 1,
    readAllMarker: 'n1',
  };

  it('says what happened, links what still exists, and marks what is new', async () => {
    await render(<InboxList slug="acme" inbox={inbox} />);

    const [first, second] = [...container.querySelectorAll('li')];

    expect(first!.textContent).toContain('New · Your checkpoint was changed');
    expect(first!.textContent).toContain('2026-12-26 05:30 UTC');
    expect(first!.querySelector('a')!.getAttribute('href')).toBe(
      '/orgs/acme/initiatives/i1/workstreams/w1/checkpoints/c1',
    );
    expect(second!.textContent).toContain('Your decision was deleted');
    expect(second!.querySelector('a, button')).toBeNull();
  });

  it.each([
    ['unassigned', 'checkpoint', 'You were taken off a checkpoint'],
    ['no_longer_owner', 'decision', 'You no longer own a decision'],
    [
      'no_longer_owner',
      'readiness_check',
      'You no longer own a readiness check',
    ],
    [
      'blocker_cancelled',
      'checkpoint',
      'Something your checkpoint was waiting on was cancelled',
    ],
  ] as const)(
    'says what was taken: %s (%s), and still links the record',
    async (reason, kind, words) => {
      const item = note('n1', { reason, subject: { ...note('n1').subject } });
      item.subject.kind = kind;
      await render(
        <InboxList slug="acme" inbox={{ ...inbox, items: [item] }} />,
      );

      expect(container.querySelector('li')!.textContent).toContain(
        `New · ${words}`,
      );
      expect(container.querySelector('li a')).not.toBeNull();
    },
  );

  it('marks one or all as read, then reads the page again', async () => {
    send.mockResolvedValue({ status: 204 });
    await render(<InboxList slug="acme" inbox={inbox} />);

    await press('Mark as read');
    expect(send).toHaveBeenLastCalledWith(
      '/v1/orgs/acme/notifications/n1/read',
      { method: 'POST' },
    );

    await press('Mark all as read');
    expect(send).toHaveBeenLastCalledWith(
      '/v1/orgs/acme/notifications/read-all',
      expect.objectContaining({ body: '{"upTo":"n1"}' }),
    );
    expect(router.refresh).toHaveBeenCalledTimes(2);
    expect(document.activeElement?.textContent).toBe('Marked all as read.');
  });

  it('says so when it fails, and leaves for sign-in when signed out', async () => {
    await render(<InboxList slug="acme" inbox={inbox} />);

    send.mockRejectedValueOnce(new Error('offline'));
    await press('Mark as read');
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    send.mockResolvedValueOnce({ status: 401 });
    await press('Mark as read');
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe('NotificationChoicesForm', () => {
  it('says what is never emailed, to the email box too', async () => {
    await render(
      <NotificationChoicesForm
        slug="acme"
        preferences={{
          assigned: true,
          owner: true,
          blockerFinished: true,
          email: false,
        }}
      />,
    );

    const email = container.querySelectorAll('input')[3]!;
    const note = container.querySelector(
      `#${email.getAttribute('aria-describedby')}`,
    )!;

    expect(note.textContent).toContain('is never emailed');
    expect(container.textContent).toContain(
      'When something my checkpoint waits on is finished or cancelled',
    );
  });

  it('saves what is ticked', async () => {
    send.mockResolvedValue({ status: 200 });
    await render(
      <NotificationChoicesForm
        slug="acme"
        preferences={{
          assigned: true,
          owner: true,
          blockerFinished: false,
          email: false,
        }}
      />,
    );

    await act(async () => container.querySelectorAll('input')[1]!.click());
    await act(async () => container.querySelectorAll('input')[3]!.click());
    await press('Save choices');

    expect(send).toHaveBeenCalledWith(
      '/v1/orgs/acme/notification-preferences',
      expect.objectContaining({
        method: 'PATCH',
        body: '{"assigned":true,"owner":false,"blockerFinished":false,"email":true}',
      }),
    );
  });
});
