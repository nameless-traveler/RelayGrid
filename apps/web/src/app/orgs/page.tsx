import type { Metadata } from 'next';

import { requireUser } from '../../session';

export const metadata: Metadata = { title: 'Organizations' };

export default async function OrganizationsPage() {
  // The layout checks too, but it does not run again when the visitor moves
  // between pages under it.
  await requireUser();

  return (
    <main>
      <h1>Organizations</h1>
      <p>You are signed in. Your organizations will be listed here.</p>
    </main>
  );
}
