import { fileURLToPath } from 'node:url';

import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Pool } from 'pg';

import type { Database } from './client.js';

/** Created by the `runtime_role` migration; the API and worker connect as it. */
export const runtimeRoleName = 'relaygrid_app';

/** Created by the `notification_relay_policies` migration; the relay only. */
export const relayRoleName = 'relaygrid_relay';

/** Folder of generated SQL migrations, next to `src` and `dist`. */
export const migrationsFolder = fileURLToPath(
  new URL('../drizzle', import.meta.url),
);

/**
 * Applies pending migrations in order. Safe to run repeatedly: applied
 * migrations are recorded and skipped. Run as the owner role, never the
 * runtime role (ADR 0004).
 */
export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder });
}

/**
 * Sets a role's login password. The password is not part of any migration, so
 * it never lands in version control. The statement is built with
 * `format('%I', ...)` and `format('%L', ...)` so neither value can inject SQL.
 */
async function setRolePassword(
  pool: Pick<Pool, 'query'>,
  role: string,
  password: string,
): Promise<void> {
  const { rows } = await pool.query<{ statement: string }>(
    "select format('alter role %I password %L', $1::text, $2::text) as statement",
    [role, password],
  );

  await pool.query(rows[0]!.statement);
}

export function setRuntimeRolePassword(
  pool: Pick<Pool, 'query'>,
  password: string,
): Promise<void> {
  return setRolePassword(pool, runtimeRoleName, password);
}

export function setRelayRolePassword(
  pool: Pick<Pool, 'query'>,
  password: string,
): Promise<void> {
  return setRolePassword(pool, relayRoleName, password);
}
