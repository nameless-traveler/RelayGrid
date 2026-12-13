import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { fetchOrganizations, landingPath } from '../../organizations';
import { requireUser } from '../../session';
import { CreateOrganizationForm } from './create-organization-form';

export const metadata: Metadata = { title: 'Organizations' };

export default async function OrganizationsPage() {
  // The layout checks too, but it does not run again when the visitor moves
  // between pages under it.
  await requireUser();

  const landing = landingPath(await fetchOrganizations());

  if (landing !== null) {
    redirect(landing);
  }

  return (
    <main>
      <h1>Organizations</h1>
      <p>You are not in an organization yet. Create one to get started.</p>
      <h2>Create an organization</h2>
      <CreateOrganizationForm />
    </main>
  );
}
