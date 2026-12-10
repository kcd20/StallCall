import type { z } from 'zod';

// The transactional outbox, for any service that must not lose an event. The
// service saves an event in the same database transaction as the change it
// describes; this relay then publishes saved-but-unsent events, oldest first,
// and marks each one sent once RabbitMQ confirms it. RabbitMQ being down only
// delays events.
//
// Delivery is "at least once": if the service stops between RabbitMQ's
// confirmation and marking the row sent, the event goes out again on the next
// round. Consumers skip duplicates by eventId.
//
// Node-only: import it as '@stallcall/shared/outbox', never from the apps.

// A service's outbox table. Each service implements it over its own database
// (see outbox.ts in payment-service and order-service).
export interface OutboxTable {
  // Up to `limit` unsent events, oldest first.
  pending(limit: number): Promise<{ id: string; payload: unknown }[]>;
  markSent(id: string): Promise<void>;
  // Counts a failed attempt and keeps the reason, to spot a stuck event.
  recordFailure(id: string, reason: string): Promise<void>;
  // Deletes up to `limit` events sent before `cutoff`; returns how many.
  deleteSentBefore(cutoff: Date, limit: number): Promise<number>;
}

export interface Publisher<E> {
  publish(event: E): Promise<void>;
}

// Pino's (and so Fastify's) logger fits this.
export interface OutboxLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface RoundResult {
  sent: number;
  // Set when a send failed and the round stopped early.
  error?: unknown;
}

// One round: sends up to `batchSize` unsent events, in the order they were
// saved. `schema` is the shared contract the events must fit.
export async function sendPending<E>(
  table: OutboxTable,
  schema: z.ZodType<E>,
  events: Publisher<E>,
  batchSize = 50,
): Promise<RoundResult> {
  const pending = await table.pending(batchSize);

  let sent = 0;
  for (const row of pending) {
    const parsed = schema.safeParse(row.payload);
    if (!parsed.success) {
      // Can never be sent as it is; record why, but don't let it hold up the
      // events behind it.
      await table.recordFailure(row.id, parsed.error.message);
      continue;
    }
    try {
      await events.publish(parsed.data);
    } catch (error) {
      // Most likely RabbitMQ is down: stop here so later events don't overtake
      // this one, and try again next round.
      await table.recordFailure(row.id, error instanceof Error ? error.message : String(error));
      return { sent, error };
    }
    await table.markSent(row.id);
    sent++;
  }
  return { sent };
}

export interface OutboxRelay {
  // Begins sending: a round now, then one every `intervalMs`.
  start(): void;
  // Runs a round now instead of waiting, e.g. right after an event is saved.
  nudge(): void;
  // Stops the timer and waits for a round in progress to finish.
  stop(): Promise<void>;
}

export interface OutboxRelayOptions<E> {
  table: OutboxTable;
  schema: z.ZodType<E>;
  events: Publisher<E>;
  log: OutboxLog;
  intervalMs?: number;
  batchSize?: number;
}

export function createOutboxRelay<E>({
  table,
  schema,
  events,
  log,
  intervalMs = 1_000,
  batchSize = 50,
}: OutboxRelayOptions<E>): OutboxRelay {
  let stopped = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let round: Promise<void> | null = null;
  // A nudge arrived during a round: run another straight after it.
  let runAgain = false;
  // Log a failing RabbitMQ once, not every second until it's back.
  let failing = false;

  function run() {
    clearTimeout(timer);
    if (stopped) return;
    if (round) {
      runAgain = true;
      return;
    }
    round = sendRound().finally(() => {
      round = null;
      if (runAgain) {
        runAgain = false;
        run();
      } else if (!stopped) {
        timer = setTimeout(run, intervalMs);
      }
    });
  }

  async function sendRound() {
    try {
      const { sent, error } = await sendPending(table, schema, events, batchSize);
      if (sent > 0) log.info({ sent }, 'published outbox events');
      if (error) {
        if (!failing) log.warn({ err: error }, 'publishing outbox events failed; will retry');
        failing = true;
        return;
      }
      if (failing) log.info({}, 'publishing outbox events works again');
      failing = false;
      // A full batch: there may be more waiting, so don't wait for the timer.
      if (sent === batchSize) runAgain = true;
    } catch (err) {
      // The database itself failed (e.g. it's restarting); try again next round.
      log.error({ err }, 'outbox relay round failed');
    }
  }

  return {
    start() {
      stopped = false;
      run();
    },
    nudge: run,
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await round;
    },
  };
}

// --- Clean-up ---

// Sent events are kept this long, then deleted, so the outbox doesn't grow
// forever. Unsent events are never deleted, however old: they are still
// waiting for RabbitMQ. The service's own tables stay the record of what happened.
export const DEFAULT_RETENTION_DAYS = 7;

export interface OutboxCleanupOptions {
  table: OutboxTable;
  log: Pick<OutboxLog, 'info' | 'error'>;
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
  table,
  log,
  retentionDays = DEFAULT_RETENTION_DAYS,
  intervalMs = 60 * 60_000,
  batchSize = 1000,
}: OutboxCleanupOptions): OutboxCleanup {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let round: Promise<unknown> | null = null;
  let stopped = true;

  async function runOnce(): Promise<number> {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60_000);
    let total = 0;
    // A batch at a time until none are left; small batches keep each delete quick.
    for (;;) {
      const deleted = await table.deleteSentBefore(cutoff, batchSize);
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
