import { Client } from 'pg';

// The Compose database, which the integration tests default to as well.
const server =
  process.env.DATABASE_URL ??
  'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid';

/**
 * No page or route adds a member yet, so the test writes the membership itself,
 * as the database owner. The person must have signed in once.
 */
export async function addMember(
  slug: string,
  email: string,
  role: 'operator' | 'contributor' | 'viewer',
): Promise<void> {
  const client = new Client({ connectionString: server });
  await client.connect();

  try {
    const { rowCount } = await client.query(
      `insert into memberships (organization_id, user_id, role)
       select o.id, u.id, $3 from organizations o, users u
       where o.slug = $1 and u.email = $2`,
      [slug, email, role],
    );

    if (rowCount !== 1) {
      throw new Error(`Could not add ${email} to ${slug}.`);
    }
  } finally {
    await client.end();
  }
}
