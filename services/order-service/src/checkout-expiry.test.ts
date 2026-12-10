import { OrderStatusChangedSchema, type OrderStatusChanged } from '@stallcall/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCheckoutExpiry, type CheckoutExpiry } from './checkout-expiry.js';
import type { EventPublisher } from './events.js';
import type { Order } from './schemas.js';

const CHECKOUT = '22222222-2222-4222-8222-222222222222';

function cancelledOrder(orderNumber: string): Order {
  return {
    id: crypto.randomUUID(),
    checkoutId: CHECKOUT,
    orderNumber,
    stallId: crypto.randomUUID(),
    customerName: 'Mei Ling',
    status: 'CANCELLED',
    totalCents: 450,
    createdAt: '2026-12-08T09:00:00.000Z',
    updatedAt: '2026-12-08T09:20:00.000Z',
    items: [],
    refund: null,
  };
}

// The store hands out these batches of cancelled orders, one per call, then
// nothing.
function setup(batches: (Order[] | Error)[], graceMinutes = 5) {
  const expireCheckouts = vi.fn<(cutoff: Date) => Promise<Order[]>>(async () => {
    const next = batches.shift() ?? [];
    if (next instanceof Error) throw next;
    return next;
  });
  const published: OrderStatusChanged[] = [];
  const events: EventPublisher = {
    publish: async (event) => {
      // Only screen updates are published directly; refund requests go
      // through the outbox.
      if (event.type !== 'OrderStatusChanged') throw new Error(`Unexpected ${event.type}`);
      published.push(event);
    },
  };
  const log = { info: vi.fn(), error: vi.fn() };
  const expiry = createCheckoutExpiry({
    store: { expireCheckouts },
    events,
    log,
    graceMinutes,
    intervalMs: 10,
  });
  return { expiry, expireCheckouts, published, log };
}

let running: CheckoutExpiry | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
});

describe('checkout expiry', () => {
  it('only expires checkouts whose deadline passed more than the grace period ago', async () => {
    const { expiry, expireCheckouts } = setup([], 5);
    const before = Date.now();

    await expiry.runOnce();

    const cutoff = expireCheckouts.mock.calls[0]![0].getTime();
    expect(cutoff).toBeGreaterThanOrEqual(before - 5 * 60_000);
    expect(cutoff).toBeLessThanOrEqual(Date.now() - 5 * 60_000);
  });

  it('announces each cancelled order, so the trackers update live', async () => {
    const orders = [cancelledOrder('A001'), cancelledOrder('A002')];
    const { expiry, published } = setup([orders]);

    expect(await expiry.runOnce()).toBe(2);

    expect(published.map((e) => [e.orderId, e.previousStatus, e.newStatus])).toEqual(
      orders.map((o) => [o.id, 'PENDING_PAYMENT', 'CANCELLED']),
    );
    for (const event of published) OrderStatusChangedSchema.parse(event);
  });

  it('keeps going batch by batch until nothing is left', async () => {
    const { expiry, expireCheckouts } = setup([[cancelledOrder('A001')], [cancelledOrder('A002')]]);

    expect(await expiry.runOnce()).toBe(2);
    expect(expireCheckouts).toHaveBeenCalledTimes(3);
  });

  it('checks again every interval once started', async () => {
    const { expiry, expireCheckouts } = setup([]);
    running = expiry;

    expiry.start();

    await vi.waitFor(() => expect(expireCheckouts.mock.calls.length).toBeGreaterThanOrEqual(3));
  });

  it('logs a failed round and tries again next time', async () => {
    const { expiry, published, log } = setup([
      new Error('database is restarting'),
      [cancelledOrder('A001')],
    ]);
    running = expiry;

    expiry.start();

    await vi.waitFor(() => expect(published).toHaveLength(1));
    expect(log.error).toHaveBeenCalledOnce();
  });

  it('does nothing more once stopped', async () => {
    const { expiry, expireCheckouts } = setup([]);
    expiry.start();
    await expiry.stop();
    const calls = expireCheckouts.mock.calls.length;

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(expireCheckouts.mock.calls.length).toBe(calls);
  });
});
