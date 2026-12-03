export const packageName = '@relaygrid/db';

export {
  checkDatabase,
  createDatabase,
  type CreateDatabaseOptions,
  type Database,
  type DatabaseConnection,
} from './client.js';
export { migrationsFolder, runMigrations } from './migrations.js';
export * from './schema.js';
export * as schema from './schema.js';
