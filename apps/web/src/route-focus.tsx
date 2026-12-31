'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

/**
 * Moves focus to the new page's heading after a navigation inside the app. The
 * link that was followed is gone, so focus would fall to the document and a
 * keyboard or screen-reader user would start again from the top. A page that
 * places focus itself keeps it, and the first load is left to the browser.
 */
export function RouteFocus() {
  const pathname = usePathname();
  const shown = useRef(pathname);

  // Placed after the page in the layout, so this runs after the page's own
  // effects have had their say.
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;

    if (document.activeElement !== document.body) return;

    const heading = document.querySelector('h1');

    if (heading === null) return;

    heading.tabIndex = -1;
    // Scrolling is the router's: back keeps the place the visitor left.
    heading.focus({ preventScroll: true });
  }, [pathname]);

  return null;
}
