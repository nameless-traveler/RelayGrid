import type { Metadata } from 'next';
import NextLink from 'next/link';
import { redirect } from 'next/navigation';

import { fetchOrganizations, landingPath } from '../../organizations';
import { requireUser } from '../../session';
import { CreateOrganizationForm } from './create-organization-form';

export const metadata: Metadata = { title: 'Organizations' };

export default async function OrganizationsPage() {
  // The layout checks too, but it does not run again when the visitor moves
  // between pages under it.
  await requireUser();

  const organizations = await fetchOrganizations();
  const landing = landingPath(organizations);

  if (landing !== null) {
    redirect(landing);
  }

  if (organizations.length > 0) {
    return (
      <main>
        <h1>Organizations</h1>
        <ul aria-label="Your organizations">
          {organizations.map((organization) => (
            <li key={organization.id}>
              <NextLink
                className="rg-link"
                href={`/orgs/${encodeURIComponent(organization.slug)}`}
              >
                {organization.name}
              </NextLink>{' '}
              (your role: {organization.role})
            </li>
          ))}
        </ul>
        <h2>Create an organization</h2>
        <CreateOrganizationForm />
      </main>
    );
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
