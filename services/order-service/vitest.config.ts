import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Load the repo-root .env (if present) so local runs see TEST_DATABASE_URL.
try {
  process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
} catch {
  // No .env file: rely on variables already set in the environment (e.g. CI).
}

export default defineConfig({
  test: {
    // Prepares the test database once, before any test file runs.
    globalSetup: ['./vitest.global-setup.ts'],
    // The *.db.test.ts files share one test database and each empties it
    // before every test, so they must not run at the same time.
    fileParallelism: false,
  },
});
