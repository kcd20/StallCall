import type { FastifyBaseLogger } from 'fastify';
import { announce, orderStatusChanged, type EventPublisher } from './events.js';
import type { OrderStore } from './order-store.js';

// Cancels checkouts nobody paid for. A checkout must be paid by its expiresAt
// (payment-service refuses payments after it); once a grace period has also
// passed, this job cancels its unpaid orders and marks it expired.
//
// The grace period gives a payment finished just before the deadline time
// for its PaymentSucceeded event to arrive (it may wait in payment-service's
// outbox while RabbitMQ is down), so it still reaches the stalls.

export const DEFAULT_EXPIRY_GRACE_MINUTES = 5;

export interface CheckoutExpiryOptions {
  store: Pick<OrderStore, 'expireCheckouts'>;
  events: EventPublisher;
  log: Pick<FastifyBaseLogger, 'info' | 'error'>;
  graceMinutes?: number;
  // How often to look for overdue checkouts.
  intervalMs?: number;
}

export interface CheckoutExpiry {
  // Looks now, then every `intervalMs`.
  start(): void;
  // Stops the timer and waits for a round in progress to finish.
  stop(): Promise<void>;
  // One round, for tests: returns how many orders were cancelled.
  runOnce(): Promise<number>;
}

export function createCheckoutExpiry({
  store,
  events,
  log,
  graceMinutes = DEFAULT_EXPIRY_GRACE_MINUTES,
  intervalMs = 15_000,
}: CheckoutExpiryOptions): CheckoutExpiry {
  let timer: NodeJS.Timeout | undefined;
  let round: Promise<number> | null = null;
  let stopped = true;

  async function runOnce(): Promise<number> {
    const cutoff = new Date(Date.now() - graceMinutes * 60_000);
    let total = 0;
    // A batch at a time until none are left.
    for (;;) {
      const cancelled = await store.expireCheckouts(cutoff);
      if (cancelled.length === 0) return total;
      // The trackers hear about it live, like any other cancellation.
      announce(
        events,
        log,
        cancelled.map((order) => orderStatusChanged(order, 'PENDING_PAYMENT')),
      );
      log.info(
        { orders: cancelled.map((order) => order.orderNumber) },
        'Cancelled orders that were not paid in time',
      );
      total += cancelled.length;
    }
  }

  function tick() {
    if (stopped) return;
    round = runOnce()
      .catch((err: unknown) => {
        // e.g. the database is restarting: try again next round.
        log.error({ err }, 'Checking for expired checkouts failed');
        return 0;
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
