import type { ReactNode } from 'react';

import { requireUser } from '../../session';

export default async function SignedInLayout({
  children,
}: {
  children: ReactNode;
}) {
  const user = await requireUser();

  return (
    <>
      <header className="app-header">
        <p>
          Signed in as <strong>{user.email}</strong>
        </p>
      </header>
      {children}
    </>
  );
}
