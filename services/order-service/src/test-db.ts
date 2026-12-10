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

// Deletes every row this service owns and restarts the order numbers at A001,
// so each test starts from an empty database.
export async function emptyTables(db: Db): Promise<void> {
  await db.$executeRawUnsafe(
    'TRUNCATE orders.order_items, orders.orders, orders.checkouts, orders.outbox_events',
  );
  await db.$executeRawUnsafe('ALTER SEQUENCE orders.order_number_seq RESTART');
}
