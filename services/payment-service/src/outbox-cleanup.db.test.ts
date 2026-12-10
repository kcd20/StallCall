import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from './db.js';
import { createOutboxCleanup } from '@stallcall/shared/outbox';
import { createOutboxTable } from './outbox.js';
import { createTestDb, emptyTables, hasTestDb } from './test-db.js';

// Runs the shared clean-up against payment-service's real outbox table in Postgres.

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000);
const quietLog = { info: () => {}, error: () => {} };

describe.skipIf(!hasTestDb)('outbox clean-up (Postgres)', () => {
  let db: Db;

  beforeAll(() => {
    db = createTestDb();
  });

  beforeEach(() => emptyTables(db));

  afterAll(() => db.$disconnect());

  // An event in the outbox, sent `sentDaysAgo` days ago (null: not sent yet).
  async function event(sentDaysAgo: number | null, createdDaysAgo = sentDaysAgo ?? 0) {
    const row = await db.outboxEvent.create({
      data: {
        id: crypto.randomUUID(),
        type: 'PaymentSucceeded',
        payload: {},
        createdAt: daysAgo(createdDaysAgo),
        publishedAt: sentDaysAgo === null ? null : daysAgo(sentDaysAgo),
      },
    });
    return row.id;
  }

  const remaining = async () =>
    (await db.outboxEvent.findMany({ select: { id: true } })).map((e) => e.id).sort();

  it('deletes events sent before the cutoff, and nothing else', async () => {
    await event(10);
    await event(8);
    const recent = await event(1);

    expect(await createOutboxTable(db).deleteSentBefore(daysAgo(7), 1000)).toBe(2);
    expect(await remaining()).toEqual([recent]);
  });

  it('never deletes an unsent event, however old', async () => {
    const stuck = await event(null, 30);

    expect(await createOutboxTable(db).deleteSentBefore(daysAgo(7), 1000)).toBe(0);
    expect(await remaining()).toEqual([stuck]);
  });

  it('deletes at most `limit` events per call', async () => {
    for (let i = 0; i < 5; i++) await event(10);

    expect(await createOutboxTable(db).deleteSentBefore(daysAgo(7), 2)).toBe(2);
    expect(await db.outboxEvent.count()).toBe(3);
  });

  it('keeps sent events for the retention period, then works through the rest in batches', async () => {
    for (let i = 0; i < 5; i++) await event(10);
    const keep = [await event(2), await event(null, 20)].sort();
    const log = { info: vi.fn(), error: vi.fn() };
    const cleanup = createOutboxCleanup({
      table: createOutboxTable(db),
      log,
      retentionDays: 7,
      batchSize: 2,
    });

    expect(await cleanup.runOnce()).toBe(5);

    expect(await remaining()).toEqual(keep);
    expect(log.info).toHaveBeenCalledWith(
      { deleted: 5, retentionDays: 7 },
      'Deleted old sent outbox events',
    );
  });

  it('cleans up as soon as it starts, and stops cleanly', async () => {
    await event(10);
    const cleanup = createOutboxCleanup({
      table: createOutboxTable(db),
      log: quietLog,
      intervalMs: 60_000,
    });

    cleanup.start();
    await vi.waitFor(async () => expect(await db.outboxEvent.count()).toBe(0));
    await cleanup.stop();
  });
});
