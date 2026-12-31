'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';

/**
 * Moves focus to the new page's heading after a navigation inside the app, also
 * one that changes only the query, such as to another page of a list. When the
 * link that was followed is gone, focus would fall to the document and a
 * keyboard or screen-reader user would start again from the top. A link that
 * stays, and a page that places focus itself, keep it; the first load is left
 * to the browser.
 */
export function RouteFocus() {
  const address = `${usePathname()}?${useSearchParams().toString()}`;
  const shown = useRef(address);

  // Placed after the page in the layout, so this runs after the page's own
  // effects have had their say.
  useEffect(() => {
    if (shown.current === address) return;
    shown.current = address;

    if (document.activeElement !== document.body) return;

    const heading = document.querySelector('h1');

    if (heading === null) return;

    heading.tabIndex = -1;
    // Scrolling is the router's: back keeps the place the visitor left.
    heading.focus({ preventScroll: true });
  }, [address]);

  return null;
}
