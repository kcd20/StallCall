import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// Load the repo-root .env (if present) so the Prisma CLI sees DATABASE_URL.
try {
  process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
} catch {
  // No .env file: rely on variables already set in the environment (e.g. CI).
}

// Point the CLI at this service's own Postgres schema. Prisma keeps its
// migration history table (_prisma_migrations) there, so each service's
// history stays separate instead of sharing one table in "public".
function inOwnSchema(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.set('schema', 'menu');
  return url.toString();
}

const url = process.env.DATABASE_URL ? inOwnSchema(process.env.DATABASE_URL) : undefined;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  // `prisma generate` needs no database, so a missing URL is fine (e.g. in CI).
  // migrate, seed and studio will report the missing URL themselves.
  datasource: url ? { url } : {},
});
