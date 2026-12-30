import { invitationTokenSchema } from '@relaygrid/contracts';
import type { Metadata } from 'next';
import NextLink from 'next/link';

import { AcceptInvitation } from '../../../accept-invitation';
import { acceptPath, roleNames } from '../../../invitation-shared';
import { lookUpInvitation } from '../../../invitations';
import { fetchCurrentUser } from '../../../session';
import { SignOutButton } from '../../orgs/sign-out-button';
import { SignInForm } from '../../sign-in/sign-in-form';

export const metadata: Metadata = {
  title: 'Invitation',
  // The address holds the token: it goes to no other page or search engine.
  referrer: 'no-referrer',
  robots: { index: false },
};

function Invalid() {
  return (
    <main>
      <h1>This invitation is no longer valid</h1>
      <p>
        It was used or withdrawn, or it has expired. Ask the person who invited
        you for a new one.
      </p>
      <p>
        <NextLink className="rg-link" href="/">
          Go to the home page
        </NextLink>
      </p>
    </main>
  );
}

export default async function AcceptInvitationPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const parsed = invitationTokenSchema.safeParse((await searchParams).token);

  if (!parsed.success) {
    return <Invalid />;
  }

  const token = parsed.data;
  const user = await fetchCurrentUser();

  if (user === null) {
    return (
      <main>
        <h1>You have an invitation</h1>
        <p>
          Sign in with the email address the invitation was sent to. We will
          email you a sign-in link that brings you back here.
        </p>
        <SignInForm callbackURL={acceptPath(token)} />
      </main>
    );
  }

  const found = await lookUpInvitation(token);

  if (found.kind === 'invalid') {
    return <Invalid />;
  }

  return (
    <>
      <header className="app-header">
        <p>
          Signed in as <strong>{user.email}</strong>
        </p>
        <SignOutButton />
      </header>
      <main>
        {found.kind === 'other_address' ? (
          <>
            <h1>This invitation is for another address</h1>
            <p>
              Sign out, open the link in the invitation again, and sign in with
              the address it was sent to.
            </p>
          </>
        ) : (
          <>
            <h1>Join {found.offer.organization.name}</h1>
            <p>You are invited with the role {roleNames[found.offer.role]}.</p>
            <AcceptInvitation token={token} />
          </>
        )}
      </main>
    </>
  );
}
