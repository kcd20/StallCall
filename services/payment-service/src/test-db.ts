import { createDb, type Db } from './db.js';

// Helpers for tests that run against a real Postgres (*.db.test.ts).
// vitest.global-setup.ts has already migrated the test database.

const url = process.env.TEST_DATABASE_URL;

// False when no test database is configured: the database tests then skip.
export const hasTestDb = Boolean(url);

export function createTestDb(): Db {
  if (!url) throw new Error('TEST_DATABASE_URL is not set');
  return createDb(url);
}

// Deletes every row this service owns (refunds, payments and unsent events),
// so each test starts from an empty database.
export async function emptyTables(db: Db): Promise<void> {
  await db.$executeRawUnsafe(
    'TRUNCATE payments.refunds, payments.payments, payments.outbox_events',
  );
}
