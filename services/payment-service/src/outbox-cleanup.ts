import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './db.js';

// Deletes outbox events that were sent a while ago (see OutboxEvent in
// schema.prisma), so the table doesn't grow forever. Unsent events are never
// touched, however old: they are still waiting for RabbitMQ. The payments
// table stays the record of every payment.

export const DEFAULT_RETENTION_DAYS = 7;

// Deletes up to `limit` events sent before `cutoff`, and returns how many.
// Small batches keep each delete quick on a busy table.
export async function deleteSentBefore(db: Db, cutoff: Date, limit = 1000): Promise<number> {
  return db.$executeRaw`
    DELETE FROM payments.outbox_events
    WHERE id IN (
      SELECT id FROM payments.outbox_events
      WHERE published_at < ${cutoff}
      LIMIT ${limit}
    )`;
}

export interface OutboxCleanupOptions {
  db: Db;
  log: Pick<FastifyBaseLogger, 'info' | 'error'>;
  // How long sent events are kept.
  retentionDays?: number;
  intervalMs?: number;
  batchSize?: number;
}

export interface OutboxCleanup {
  // Cleans up now, then every `intervalMs`.
  start(): void;
  // Stops the timer and waits for a round in progress to finish.
  stop(): Promise<void>;
  // One round: returns how many events were deleted.
  runOnce(): Promise<number>;
}

export function createOutboxCleanup({
  db,
  log,
  retentionDays = DEFAULT_RETENTION_DAYS,
  intervalMs = 60 * 60_000,
  batchSize = 1000,
}: OutboxCleanupOptions): OutboxCleanup {
  let timer: NodeJS.Timeout | undefined;
  let round: Promise<unknown> | null = null;
  let stopped = true;

  async function runOnce(): Promise<number> {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60_000);
    let total = 0;
    // A batch at a time until none are left.
    for (;;) {
      const deleted = await deleteSentBefore(db, cutoff, batchSize);
      total += deleted;
      if (deleted < batchSize) break;
    }
    if (total > 0) log.info({ deleted: total, retentionDays }, 'Deleted old sent outbox events');
    return total;
  }

  function tick() {
    if (stopped) return;
    round = runOnce()
      .catch((err: unknown) => {
        // e.g. the database is restarting: try again next round.
        log.error({ err }, 'Cleaning up the outbox failed');
      })
      .finally(() => {
        round = null;
        if (!stopped) timer = setTimeout(tick, intervalMs);
      });
  }

  return {
    start() {
      stopped = false;
      tick();
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await round;
    },
    runOnce,
  };
}
