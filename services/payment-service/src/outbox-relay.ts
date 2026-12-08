import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './db.js';
import { PaymentEventSchema, type EventPublisher } from './events.js';

// The background sender for the transactional outbox (see OutboxEvent in
// schema.prisma): publishes events that are saved but not yet sent, oldest
// first, and marks each one sent once RabbitMQ confirms it.
//
// Delivery is "at least once": if the service stops between RabbitMQ's
// confirmation and marking the row sent, the event goes out again on the next
// round. Consumers skip duplicates by eventId.

export interface RoundResult {
  sent: number;
  // Set when a send failed and the round stopped early.
  error?: unknown;
}

// One round: sends up to `batchSize` unsent events, in the order they were saved.
export async function sendPending(
  db: Db,
  events: EventPublisher,
  batchSize = 50,
): Promise<RoundResult> {
  const pending = await db.outboxEvent.findMany({
    where: { publishedAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: batchSize,
  });

  let sent = 0;
  for (const row of pending) {
    const parsed = PaymentEventSchema.safeParse(row.payload);
    if (!parsed.success) {
      // Can never be sent as it is; record why, but don't let it hold up the
      // events behind it.
      await recordFailure(db, row.id, parsed.error);
      continue;
    }
    try {
      await events.publish(parsed.data);
    } catch (error) {
      // Most likely RabbitMQ is down: stop here so later events don't overtake
      // this one, and try again next round.
      await recordFailure(db, row.id, error);
      return { sent, error };
    }
    await db.outboxEvent.update({ where: { id: row.id }, data: { publishedAt: new Date() } });
    sent++;
  }
  return { sent };
}

function recordFailure(db: Db, id: string, error: unknown) {
  return db.outboxEvent.update({
    where: { id },
    data: {
      attempts: { increment: 1 },
      lastError: error instanceof Error ? error.message : String(error),
    },
  });
}

export interface OutboxRelay {
  // Begins sending: a round now, then one every `intervalMs`.
  start(): void;
  // Runs a round now instead of waiting, e.g. right after a payment finishes.
  nudge(): void;
  // Stops the timer and waits for a round in progress to finish.
  stop(): Promise<void>;
}

export interface OutboxRelayOptions {
  db: Db;
  events: EventPublisher;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
  intervalMs?: number;
  batchSize?: number;
}

export function createOutboxRelay({
  db,
  events,
  log,
  intervalMs = 1_000,
  batchSize = 50,
}: OutboxRelayOptions): OutboxRelay {
  let stopped = true;
  let timer: NodeJS.Timeout | undefined;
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
      const { sent, error } = await sendPending(db, events, batchSize);
      if (sent > 0) log.info({ sent }, 'published outbox events');
      if (error) {
        if (!failing) log.warn({ err: error }, 'publishing outbox events failed; will retry');
        failing = true;
        return;
      }
      if (failing) log.info('publishing outbox events works again');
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
