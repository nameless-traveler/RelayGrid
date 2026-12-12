import type { Metadata } from 'next';

import { fetchOrganization } from '../../../organizations';
import { requireUser } from '../../../session';

interface Props {
  params: Promise<{ orgSlug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orgSlug } = await params;

  return { title: (await fetchOrganization(orgSlug)).name };
}

export default async function OrganizationPage({ params }: Props) {
  await requireUser();

  const organization = await fetchOrganization((await params).orgSlug);

  return (
    <main>
      <h1>{organization.name}</h1>
      <p>Your role: {organization.role}.</p>
    </main>
  );
}
