import type { Metadata } from 'next';
import NextLink from 'next/link';
import { notFound } from 'next/navigation';

import {
  canManageInitiatives,
  listHref,
} from '../../../../../initiative-shared';
import { fetchOrganization } from '../../../../../organizations';
import { requireUser } from '../../../../../session';

import { CreateInitiativeForm } from './create-initiative-form';

interface Props {
  params: Promise<{ orgSlug: string }>;
}

export const metadata: Metadata = { title: 'New initiative' };

export default async function NewInitiativePage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  await requireUser();

  const { orgSlug } = await params;
  const organization = await fetchOrganization(orgSlug);

  // The API refuses anyone else, so the form is not offered to them.
  if (!canManageInitiatives(organization.role)) {
    notFound();
  }

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={listHref(organization.slug)}>
          Initiatives
        </NextLink>
      </p>
      <h1>New initiative</h1>
      <CreateInitiativeForm slug={organization.slug} />
    </main>
  );
}
