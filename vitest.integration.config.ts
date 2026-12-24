import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const source = (path: string) =>
  fileURLToPath(new URL(`./${path}`, import.meta.url));

// Integration tests need the local PostgreSQL service (`pnpm services:up`) and
// DATABASE_URL, which defaults to the Docker Compose database.
export default defineConfig({
  resolve: {
    alias: {
      '@relaygrid/config': source('packages/config/src/index.ts'),
      '@relaygrid/contracts': source('packages/contracts/src/index.ts'),
      // The more specific alias must come first, or the prefix would win.
      '@relaygrid/db/testing': source('packages/db/src/testing.ts'),
      '@relaygrid/db': source('packages/db/src/index.ts'),
      '@relaygrid/domain': source('packages/domain/src/index.ts'),
      '@relaygrid/observability': source('packages/observability/src/index.ts'),
    },
  },
  test: {
    include: ['**/src/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    fileParallelism: false,
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
