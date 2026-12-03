import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;

function defaultPoolErrorHandler(error: Error): void {
  console.error('Idle PostgreSQL client error:', error.message);
}

export interface DatabaseConnection {
  readonly db: Database;
  readonly pool: Pool;
  /** Closes every pooled connection. Call once on shutdown. */
  close(): Promise<void>;
}

export interface CreateDatabaseOptions {
  /**
   * Called when an idle pooled connection fails, for example when PostgreSQL
   * restarts. `pg` emits that as an `error` event, and Node would terminate
   * the process if nothing listened. The pool discards the broken connection
   * and opens a new one on the next query.
   */
  onPoolError?: (error: Error) => void;
}

export function createDatabase(
  connectionString: string,
  { onPoolError = defaultPoolErrorHandler }: CreateDatabaseOptions = {},
): DatabaseConnection {
  const pool = new Pool({ connectionString });

  pool.on('error', onPoolError);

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
