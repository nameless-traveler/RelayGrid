import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;

export interface DatabaseConnection {
  readonly db: Database;
  readonly pool: Pool;
  /** Closes every pooled connection. Call once on shutdown. */
  close(): Promise<void>;
}

export function createDatabase(connectionString: string): DatabaseConnection {
  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });

  return {
    db,
    pool,
    close: () => pool.end(),
  };
}

/**
 * Readiness probe. Resolves when PostgreSQL answers a trivial query and
 * rejects otherwise, so callers decide how to report the failure.
 */
export async function checkDatabase(
  connection: Pick<DatabaseConnection, 'pool'>,
): Promise<void> {
  await connection.pool.query('select 1');
}
