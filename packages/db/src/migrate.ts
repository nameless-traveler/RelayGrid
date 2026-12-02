import { createDatabase } from './client.js';
import { runMigrations } from './migrations.js';

async function main(): Promise<void> {
  const connectionString = process.env['DATABASE_URL'];

  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is required. Copy packages/db/.env.example to packages/db/.env or export it.',
    );
  }

  const connection = createDatabase(connectionString);

  try {
    await runMigrations(connection.db);
    console.info('Migrations applied.');
  } finally {
    await connection.close();
  }
}

void main().catch((error: unknown) => {
  console.error('Migration failed:', error);
  process.exitCode = 1;
});
