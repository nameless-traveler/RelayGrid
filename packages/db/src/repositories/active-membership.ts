import { and, eq, isNull } from 'drizzle-orm';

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
