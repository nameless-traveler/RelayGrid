import { sql } from 'drizzle-orm';

import type { Database } from './client.js';

export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface DatabaseContext {
  /** The authenticated user. Lets them read their own memberships. */
  readonly userId?: string | undefined;
  /** The active organization. Scopes every tenant-owned row (ADR 0004). */
  readonly organizationId?: string | undefined;
  /**
   * Lets a person who is not a member yet read the one invitation whose token
   * they hold (RG-011).
   */
  readonly invitationTokenHash?: string | undefined;
}

/**
 * Runs `work` in a transaction whose row-level security context is `context`.
 *
 * The settings use `set_config(..., true)`, so they last for this transaction
 * only and cannot leak to the next user of a pooled connection. Tenant-scoped
 * queries must therefore always run through this helper. Values come from the
 * authenticated request context, never from request input.
 */
export function withContext<T>(
  db: Database,
  context: DatabaseContext,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.user_id', ${context.userId ?? ''}, true),
        set_config('app.organization_id', ${context.organizationId ?? ''}, true),
        set_config('app.invitation_token_hash', ${context.invitationTokenHash ?? ''}, true)`,
    );

    return work(tx);
  });
}
