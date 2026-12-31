// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { RemoveMember, RoleForm } from './member-actions';
import { notSaved } from './member-shared';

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

// A button that is pressed has focus, and `click()` alone does not give it.
const press = (name: string) =>
  act(async () => {
    const button = [...container.querySelectorAll('button')].find(
      (one) => one.textContent === name,
    )!;
    button.focus();
    button.click();
  });

const choose = (value: string) =>
  act(async () => {
    const select = container.querySelector('select')!;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });

const focused = () => document.activeElement?.textContent;
const buttons = () =>
  [...container.querySelectorAll('button')].map((one) => one.textContent);

const answer = (status: number, code?: string) =>
  send.mockImplementation(() =>
    Promise.resolve(
      new Response(
        status === 204
          ? null
          : JSON.stringify({
              error: { code, message: 'x', correlationId: 'c' },
            }),
        { status },
      ),
    ),
  );

const offline = () =>
  send.mockImplementation(() => Promise.reject(new Error('offline')));

const url = '/v1/orgs/acme/members/u1';

describe('RoleForm', () => {
  const form = (self = false) => (
    <RoleForm
      slug="acme"
      userId="u1"
      current="contributor"
      roles={['contributor', 'viewer']}
      self={self}
      invitations={0}
    />
  );

  it('starts at their role, and says when nothing changed, without a request', async () => {
    await render(form());

    expect(container.querySelector('select')!.value).toBe('contributor');
    await press('Save role');

    expect(focused()).toBe('Nothing to change.');
    expect(send).not.toHaveBeenCalled();
  });

  it('warns about a viewer, saves, and reads the page again', async () => {
    answer(200);
    await render(form());
    await choose('viewer');

    const select = container.querySelector('select')!;
    expect(
      document.getElementById(select.getAttribute('aria-describedby')!)!
        .textContent,
    ).toContain('cannot record results');

    await press('Save role');

    expect(send).toHaveBeenCalledWith(url, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: '{"role":"viewer"}',
    });
    expect(focused()).toBe('Their role is now viewer.');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('speaks to the person changing their own', async () => {
    answer(200);
    await render(form(true));
    await choose('viewer');
    await press('Save role');

    expect(focused()).toBe('Your role is now viewer.');
  });

  it.each([
    [409, 'last_owner', 'at least one owner'],
    [403, 'forbidden', 'does not allow'],
  ])('shows why a %i refused', async (status, code, words) => {
    answer(status, code);
    await render(form());
    await choose('viewer');
    await press('Save role');

    expect(focused()).toContain(words);
  });

  it('goes to sign-in when the session is gone, and says so when offline', async () => {
    answer(401, 'unauthenticated');
    await render(form());
    await choose('viewer');
    await press('Save role');
    expect(router.replace).toHaveBeenCalledWith('/sign-in');

    offline();
    await press('Save role');
    expect(focused()).toBe(notSaved);
  });
});

describe('RemoveMember', () => {
  const work = {
    initiatives: 0,
    workstreams: 0,
    checkpoints: 1,
    readinessChecks: 0,
    decisions: 0,
    invitations: 0,
  };
  const member = (self = false) => (
    <RemoveMember slug="acme" userId="u1" self={self} work={work} />
  );

  it('says what it does, and asks a second time', async () => {
    await render(member());

    expect(container.textContent).toContain('1 checkpoint');
    await press('Remove from organization');
    expect(focused()).toBe('Confirm removal');
    expect(send).not.toHaveBeenCalled();

    await press('Keep them');
    expect(buttons()).toEqual(['Remove from organization']);
    expect(focused()).toBe('Remove from organization');
  });

  it('removes and goes back to the members', async () => {
    answer(204);
    await render(member());
    await press('Remove from organization');
    await press('Confirm removal');

    expect(send).toHaveBeenCalledWith(url, { method: 'DELETE' });
    expect(router.replace).toHaveBeenCalledWith('/orgs/acme/members');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('lets the visitor leave, or stay', async () => {
    answer(204);
    await render(member(true));
    await press('Leave organization');
    await press('Stay');
    expect(focused()).toBe('Leave organization');
    await press('Leave organization');
    await press('Confirm leaving');

    expect(router.replace).toHaveBeenCalledWith('/orgs');
  });

  it('shows why it was refused, and offers it again', async () => {
    answer(409, 'last_owner');
    await render(member(true));
    await press('Leave organization');
    await press('Confirm leaving');

    expect(focused()).toContain('at least one owner');
    expect(buttons()).toEqual(['Leave organization']);
  });

  it('goes to sign-in when the session is gone, and says so when offline', async () => {
    answer(401, 'unauthenticated');
    await render(member());
    await press('Remove from organization');
    await press('Confirm removal');
    expect(router.replace).toHaveBeenCalledWith('/sign-in');

    await act(async () => root.unmount());
    root = createRoot(container);
    offline();
    await render(member());
    await press('Remove from organization');
    await press('Confirm removal');
    expect(focused()).toBe(notSaved);
  });
});
