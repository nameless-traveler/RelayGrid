import type { Metadata } from 'next';

import { cameFromSignOut, problemFromLinkError } from './messages';
import { SignInForm } from './sign-in-form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string | string[];
    'signed-out'?: string | string[];
  }>;
}) {
  const { error, 'signed-out': signedOut } = await searchParams;

  return (
    <main>
      <h1>Sign in</h1>
      <p>Enter your email and we will send you a link. No password needed.</p>
      <SignInForm
        linkProblem={problemFromLinkError(error)}
        signedOut={cameFromSignOut(signedOut)}
      />
    </main>
  );
}
