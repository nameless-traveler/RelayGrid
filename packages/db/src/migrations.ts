import { fileURLToPath } from 'node:url';

import { migrate } from 'drizzle-orm/node-postgres/migrator';

import type { Database } from './client.js';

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
