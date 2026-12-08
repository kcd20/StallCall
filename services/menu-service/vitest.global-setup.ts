import { execFileSync } from 'node:child_process';

// Runs once before the tests. When TEST_DATABASE_URL is set, brings the test
// database up to date with this service's migrations (Prisma creates the
// database if it doesn't exist yet). Without it, the database tests skip.
export default function setup() {
  const url = process.env.TEST_DATABASE_URL;

  if (!url) {
    // Skipping silently in CI would hide that the database tests never ran.
    if (process.env.CI) throw new Error('TEST_DATABASE_URL must be set in CI');
    console.warn('TEST_DATABASE_URL is not set: skipping the database tests.');
    return;
  }

  // The tests empty the tables, so never point them at a real database.
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_test')) {
    throw new Error(`TEST_DATABASE_URL must name a database ending in _test, got "${name}"`);
  }

  try {
    // prisma.config.ts reads DATABASE_URL, so point it at the test database.
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  } catch (err) {
    const output = (err as { stderr?: Buffer; stdout?: Buffer }).stderr?.toString() || String(err);
    throw new Error(
      `Couldn't migrate the test database (is Postgres running? try \`docker compose up -d\`).\n${output}`,
    );
  }
}
