import type { Metadata } from 'next';
import NextLink from 'next/link';

import { fetchNextActions } from '../../../../next-actions';
import { NextActionsList } from '../../../../next-actions-list';
import { fetchOrganization } from '../../../../organizations';
import { requireUser } from '../../../../session';

interface Props {
  params: Promise<{ orgSlug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await fetchOrganization((await params).orgSlug);

  return { title: `Your next actions · ${name}` };
}

export default async function NextActionsPage({ params }: Props) {
  // A layout does not run again when the visitor moves between its pages.
  await requireUser();

  const organization = await fetchOrganization((await params).orgSlug);
  const queue = await fetchNextActions(organization.slug);

  return (
    <main>
      <p>
        <NextLink className="rg-link" href={`/orgs/${organization.slug}`}>
          {organization.name}
        </NextLink>
      </p>
      <h1>Your next actions</h1>
      <NextActionsList slug={organization.slug} queue={queue} />
    </main>
  );
}
