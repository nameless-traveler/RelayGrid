import { defineConfig } from 'vitest/config';

// Integration tests need the local PostgreSQL service (`pnpm services:up`) and
// DATABASE_URL, which defaults to the Docker Compose database.
export default defineConfig({
  test: {
    include: ['**/src/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    fileParallelism: false,
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
