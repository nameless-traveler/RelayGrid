import { randomBytes } from 'node:crypto';

import { createDatabase, type DatabaseConnection } from './client.js';
import {
  relayRoleName,
  runMigrations,
  runtimeRoleName,
  setRelayRolePassword,
  setRuntimeRolePassword,
} from './migrations.js';

/**
 * Helpers for integration tests. Import them from `@relaygrid/db/testing`;
 * application code must not.
 */

/** The PostgreSQL server the tests use; defaults to the Docker Compose one. */
export function testServerUrl(): string {
  return (
    process.env['DATABASE_URL'] ??
    'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid'
  );
}

/**
 * The runtime role belongs to the whole server, so tests must leave its
 * password at the value the stack is configured with. Any other value locks
 * out an API that starts afterwards (it answers `/health/ready` with 503).
 */
export function configuredRuntimePassword(): string {
  return process.env['RUNTIME_ROLE_PASSWORD'] ?? 'relaygrid_app';
}

/** As above, for the relay role. */
function configuredRelayPassword(): string {
  return process.env['RELAY_ROLE_PASSWORD'] ?? 'relaygrid_relay';
}

export interface CreateTestDatabaseOptions {
  /** Lowercase letters, digits, and underscores; a random suffix is added. */
  readonly prefix?: string;
  /**
   * Overrides the runtime role's password for this database, for tests that
   * check how it is stored. The configured password is restored on `drop()`.
   */
  readonly runtimePassword?: string;
}

export interface TestDatabase {
  readonly name: string;
  /** The server's admin role and table owner. Bypasses row-level security. */
  readonly owner: DatabaseConnection;
  /** The restricted role the API and worker run as; row-level security applies. */
  readonly runtime: DatabaseConnection;
  /** The role the outbox relay runs as. */
  readonly relay: DatabaseConnection;
  /** Connection string for the database as the given role. */
  urlFor(role: 'owner' | 'runtime' | 'relay'): string;
  /** Closes both connections and drops the database. */
  drop(): Promise<void>;
}

/**
 * Creates a uniquely named, fully migrated database with the runtime role
 * ready to use, so every integration test starts from the real schema and
 * connects the way the application does.
 */
export async function createTestDatabase({
  prefix = 'relaygrid_it',
  runtimePassword = configuredRuntimePassword(),
}: CreateTestDatabaseOptions = {}): Promise<TestDatabase> {
  if (!/^[a-z0-9_]{1,40}$/.test(prefix)) {
    throw new Error(`Invalid test database prefix: ${prefix}`);
  }

  const name = `${prefix}_${randomBytes(6).toString('hex')}`;
  const serverUrl = new URL(testServerUrl());
  const admin = createDatabase(serverUrl.toString());
  let owner: DatabaseConnection | undefined;
  let runtime: DatabaseConnection | undefined;
  let relay: DatabaseConnection | undefined;

  function urlFor(role: 'owner' | 'runtime' | 'relay'): string {
    const url = new URL(serverUrl);
    url.pathname = `/${name}`;

    if (role === 'runtime') {
      url.username = runtimeRoleName;
      url.password = runtimePassword;
    }

    if (role === 'relay') {
      url.username = relayRoleName;
      url.password = configuredRelayPassword();
    }

    return url.toString();
  }

  async function drop(): Promise<void> {
    if (owner && runtimePassword !== configuredRuntimePassword()) {
      await setRuntimeRolePassword(owner.pool, configuredRuntimePassword());
    }

    // Close the database's own connections first, or the drop would wait.
    await runtime?.close();
    await relay?.close();
    await owner?.close();
    await admin.pool.query(`drop database if exists ${name} with (force)`);
    await admin.close();
  }

  try {
    await admin.pool.query(`create database ${name}`);

    owner = createDatabase(urlFor('owner'));
    await runMigrations(owner.db);
    await setRuntimeRolePassword(owner.pool, runtimePassword);
    await setRelayRolePassword(owner.pool, configuredRelayPassword());
    runtime = createDatabase(urlFor('runtime'));
    relay = createDatabase(urlFor('relay'));

    return { name, owner, runtime, relay, urlFor, drop };
  } catch (error) {
    await drop().catch(() => undefined);
    throw error;
  }
}

/**
 * The SQLSTATE of the error a statement fails with. Drizzle wraps driver
 * errors, so this looks through `cause`. Throws if the statement succeeds.
 */
export async function sqlState(operation: Promise<unknown>): Promise<string> {
  try {
    await operation;
  } catch (error) {
    let current: unknown = error;

    while (current && typeof current === 'object') {
      const { code, cause } = current as { code?: unknown; cause?: unknown };

      if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) {
        return code;
      }

      current = cause;
    }

    throw error;
  }

  throw new Error('Expected the statement to fail, but it succeeded.');
}
