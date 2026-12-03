import { Pool } from 'pg';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { checkDatabase, createDatabase } from './client.js';

const databaseUrl =
  process.env['DATABASE_URL'] ??
  'postgresql://relaygrid:relaygrid@localhost:5432/relaygrid';

describe('database client resilience', () => {
  const admin = new Pool({ connectionString: databaseUrl });

  afterAll(async () => {
    await admin.end();
  });

  it('survives a dropped idle connection and recovers on the next query', async () => {
    const onPoolError = vi.fn();
    const connection = createDatabase(databaseUrl, { onPoolError });

    try {
      const backend = await connection.pool.query<{ pid: number }>(
        'select pg_backend_pid() as pid',
      );
      const pid = backend.rows[0]!.pid;

      // Simulates PostgreSQL restarting or a pooler closing the connection.
      // Without an error listener on the pool, this crashes the process.
      await admin.query('select pg_terminate_backend($1)', [pid]);
      await vi.waitFor(() => expect(onPoolError).toHaveBeenCalledTimes(1));

      await expect(checkDatabase(connection)).resolves.toBeUndefined();
    } finally {
      await connection.close();
    }
  });
});
