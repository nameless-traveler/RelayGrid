import '@relaygrid/design-system/styles.css';
import './globals.css';

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: { default: 'Relaygrid', template: '%s · Relaygrid' },
  description:
    'Delivery operations for cross-functional teams: dependencies, readiness, decisions, and risk.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
