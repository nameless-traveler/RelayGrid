import { and, eq, isNull, sql } from 'drizzle-orm';

import type { Transaction } from '../context.js';
import { memberships } from '../schema.js';

/**
 * The id of the user's active membership in the organization, if any. A
 * foreign key cannot tell an active membership from a removed one, so the
 * repositories that name a member (an actor, an owner) ask here.
 */
export async function findActiveMembershipId(
  tx: Transaction,
  organizationId: string,
  userId: string,
): Promise<string | null> {
  const [found] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        isNull(memberships.removedAt),
      ),
    )
    .limit(1);

  return found?.id ?? null;
}

/**
 * Memberships and roles change one at a time for an organization
 * (`exclusive`). Whatever names a member as an owner or assignee, or opens
 * finished work again, holds them steady (`shared`), so that a removal cannot
 * miss what is being assigned. Take it first in a transaction, before any row
 * lock. It lasts until the transaction ends.
 */
export async function lockMembership(
  tx: Transaction,
  organizationId: string,
  mode: 'exclusive' | 'shared' = 'exclusive',
): Promise<void> {
  const key = sql`hashtextextended(${`members:${organizationId}`}, 0)`;

  await tx.execute(
    mode === 'shared'
      ? sql`select pg_advisory_xact_lock_shared(${key})`
      : sql`select pg_advisory_xact_lock(${key})`,
  );
}
