import { sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';

import type { Transaction } from '../context.js';

/**
 * Takes a row lock, in a statement of its own; read the record in the next
 * one. A locked read that also joins the owner reads no owner when it had to
 * wait for a change of owner: PostgreSQL checks the new row against the member
 * it had already joined.
 */
export async function lockRow(
  tx: Transaction,
  table: PgTable,
  where: SQL,
): Promise<void> {
  await tx
    .select({ locked: sql`1` })
    .from(table)
    .where(where)
    .for('update');
}
