import type { Metadata } from 'next';

import { problemFromLinkError } from './messages';
import { SignInForm } from './sign-in-form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const { error } = await searchParams;

  return (
    <main>
      <h1>Sign in</h1>
      <p>Enter your email and we will send you a link. No password needed.</p>
      <SignInForm linkProblem={problemFromLinkError(error)} />
    </main>
  );
}
