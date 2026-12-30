import { defineConfig, devices } from '@playwright/test';

// The browser flow tests drive a stack that is already running: the built web
// app in front of the API, with Mailpit catching the sign-in email. They do
// not start one. CI starts it; see "Browser flow test" in
// docs/agent-context/README.md.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  // The tests share one database and one mailbox, and a retry would hide a
  // flake, so run one at a time and fail on the first miss.
  workers: 1,
  retries: 0,
  // A journey signs in, waits for the worker, and scans pages in two themes;
  // the longest came within 3 seconds of the default 30 on CI. Each expectation
  // still gives up after 5 seconds unless it says otherwise.
  timeout: 90_000,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.WEB_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
});
