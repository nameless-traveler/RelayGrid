import { fileURLToPath } from 'node:url';

import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@relaygrid/config': fileURLToPath(
        new URL('./packages/config/src/index.ts', import.meta.url),
      ),
      '@relaygrid/contracts': fileURLToPath(
        new URL('./packages/contracts/src/index.ts', import.meta.url),
      ),
      '@relaygrid/observability': fileURLToPath(
        new URL('./packages/observability/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    coverage: {
      exclude: [
        '**/*.test.ts',
        '**/*.test.tsx',
        // Test support (the multi-tenant world); it is exercised by the
        // integration tests, not by unit tests.
        '**/testing/**',
        '**/index.ts',
        '**/main.ts',
        // Command-line wrapper that writes or compares openapi/v1.json; the
        // `openapi:check` CI step runs it, and openapi.test.ts covers the logic.
        '**/cli.ts',
        // Thin wiring of Better Auth onto the database; it has no logic that
        // runs without PostgreSQL, so apps/api/src/auth/auth.integration.test.ts
        // covers it (pnpm test:integration, which CI runs).
        'apps/api/src/auth/better-auth.ts',
      ],
      include: [
        'apps/api/src/**/*.ts',
        'apps/web/src/**/*.ts',
        'apps/worker/src/**/*.ts',
        'packages/config/src/**/*.ts',
        'packages/contracts/src/**/*.ts',
        'packages/design-system/src/**/*.{ts,tsx}',
        'packages/observability/src/**/*.ts',
      ],
      provider: 'v8',
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: {
        branches: 85,
        functions: 95,
        lines: 95,
        statements: 95,
      },
    },
    // Integration tests need PostgreSQL and run with `pnpm test:integration`.
    exclude: [...configDefaults.exclude, '**/*.integration.test.ts'],
    include: [
      'apps/**/src/**/*.test.ts',
      'infra/**/*.test.ts',
      'packages/**/src/**/*.test.{ts,tsx}',
    ],
  },
});
