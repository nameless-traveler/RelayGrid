import type { ReactNode } from 'react';

import { requireUser } from '../../session';

import { SignOutButton } from './sign-out-button';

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
        <SignOutButton />
      </header>
      {children}
    </>
  );
}
