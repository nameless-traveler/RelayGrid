// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const route = vi.hoisted(() => ({ pathname: '/orgs' }));

vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

import { RouteFocus } from './route-focus';

const page = (title: string) => (
  <>
    <main key={title}>
      <h1>{title}</h1>
      <button type="button">Do it</button>
    </main>
    <RouteFocus />
  </>
);

afterEach(() => {
  cleanup();
  route.pathname = '/orgs';
});

describe('RouteFocus', () => {
  it('leaves focus alone on the first load', () => {
    render(page('Organizations'));

    expect(document.activeElement).toBe(document.body);
  });

  it('moves focus to the new page’s heading after a navigation', () => {
    const { rerender } = render(page('Organizations'));

    route.pathname = '/orgs/acme';
    rerender(page('Acme'));

    expect(document.activeElement?.textContent).toBe('Acme');
    expect(document.activeElement?.tagName).toBe('H1');
    // Focusable by script only: not a stop in the tab order.
    expect((document.activeElement as HTMLElement).tabIndex).toBe(-1);
  });

  it('leaves focus where the page put it', () => {
    const { rerender, getByRole } = render(page('Organizations'));

    getByRole('button').focus();
    route.pathname = '/orgs/acme';
    rerender(
      <>
        <main key="Organizations">
          <h1>Organizations</h1>
          <button type="button">Do it</button>
        </main>
        <RouteFocus />
      </>,
    );

    expect(document.activeElement).toBe(getByRole('button'));
  });

  it('does nothing when only the query changed, such as a view or a filter', () => {
    const { rerender } = render(page('Delivery map'));

    rerender(page('Delivery map'));

    expect(document.activeElement).toBe(document.body);
  });

  it('does nothing on a page without a heading', () => {
    const { rerender } = render(page('Organizations'));

    route.pathname = '/elsewhere';
    rerender(
      <>
        <p>Nothing here</p>
        <RouteFocus />
      </>,
    );

    expect(document.activeElement).toBe(document.body);
  });
});
