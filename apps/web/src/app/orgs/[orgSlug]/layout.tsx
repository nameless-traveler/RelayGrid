import type { ReactNode } from 'react';

import { LiveUpdates } from '../../../live-updates';

/** Keeps every page of an organization current while it is being looked at. */
export default async function OrganizationLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;

  return (
    <>
      {children}
      <LiveUpdates orgSlug={orgSlug} />
    </>
  );
}
