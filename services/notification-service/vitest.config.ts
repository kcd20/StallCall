import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Load the repo-root .env (if present) so local runs see TEST_RABBITMQ_URL.
try {
  process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
} catch {
  // No .env file: rely on variables already set in the environment (e.g. CI).
}

export default defineConfig({});
