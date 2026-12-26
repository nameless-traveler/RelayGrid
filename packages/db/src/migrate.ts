import { createDatabase } from './client.js';
import {
  runMigrations,
  setRelayRolePassword,
  setRuntimeRolePassword,
} from './migrations.js';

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

    const runtimePassword = process.env['RUNTIME_ROLE_PASSWORD'];

    if (runtimePassword) {
      await setRuntimeRolePassword(connection.pool, runtimePassword);
      console.info('Runtime role password set.');
    } else {
      console.info(
        'RUNTIME_ROLE_PASSWORD is not set; the runtime role keeps its current password.',
      );
    }

    const relayPassword = process.env['RELAY_ROLE_PASSWORD'];

    if (relayPassword) {
      await setRelayRolePassword(connection.pool, relayPassword);
      console.info('Relay role password set.');
    } else {
      console.info(
        'RELAY_ROLE_PASSWORD is not set; the relay role keeps its current password.',
      );
    }
  } finally {
    await connection.close();
  }
}

void main().catch((error: unknown) => {
  console.error('Migration failed:', error);
  process.exitCode = 1;
});
