import '@relaygrid/design-system/styles.css';
import './globals.css';

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { RouteFocus } from '../route-focus';

export const metadata: Metadata = {
  title: { default: 'Relaygrid', template: '%s · Relaygrid' },
  description:
    'Delivery operations for cross-functional teams: dependencies, readiness, decisions, and risk.',
};

// The Content-Security-Policy needs a nonce per request (src/proxy.ts), and
// Next.js can only put one on pages it renders per request, so no page here is
// built ahead of time.
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <RouteFocus />
      </body>
    </html>
  );
}
