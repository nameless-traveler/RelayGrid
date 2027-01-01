import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';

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

/**
 * The new `updated_at` of a check or a decision, which a delete compares with
 * the history (`unchangedSince`). `now()` is when the transaction began, so one
 * that began first and got the row second would move the time back. This is
 * read once the row is locked, and is at least a millisecond after the change
 * before. The database stamps the history row with it.
 */
export const changeTime = (updatedAt: AnyPgColumn) =>
  sql`greatest(clock_timestamp(), ${updatedAt} + interval '1 millisecond')`;
