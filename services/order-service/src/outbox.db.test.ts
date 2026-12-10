import { sendPending } from '@stallcall/shared/outbox';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './db.js';
import { OrderServiceEventSchema, type OrderServiceEvent } from './events.js';
import { createPrismaOrderStore, type OrderStore } from './order-store.js';
import { createOutboxTable } from './outbox.js';
import { createTestDb, emptyTables, hasTestDb } from './test-db.js';

// The shared relay (tested in payment-service) running over order-service's
// own outbox table: what the store saves is what goes out. RabbitMQ is a fake.

describe.skipIf(!hasTestDb)("order-service's outbox (Postgres)", () => {
  let db: Db;
  let store: OrderStore;

  beforeAll(() => {
    db = createTestDb();
    store = createPrismaOrderStore(db);
  });

  beforeEach(() => emptyTables(db));

  afterAll(() => db.$disconnect());

  it("sends a cancelled paid order's refund request once, and marks it sent", async () => {
    const checkout = await store.createCheckout({
      customerName: 'Mei Ling',
      totalCents: 650,
      expiresAt: new Date(Date.now() + 15 * 60_000),
      orders: [
        {
          stallId: crypto.randomUUID(),
          totalCents: 650,
          items: [
            {
              dishId: crypto.randomUUID(),
              dishName: 'Laksa',
              unitPriceCents: 650,
              quantity: 1,
              notes: '',
            },
          ],
        },
      ],
    });
    const order = checkout.orders[0]!;
    await store.markCheckoutPaid(checkout.id);
    await store.updateStatus(order.id, 'RECEIVED', 'CANCELLED');
    const sent: OrderServiceEvent[] = [];
    const rabbit = { publish: async (event: OrderServiceEvent) => void sent.push(event) };
    const table = createOutboxTable(db);

    expect(await sendPending(table, OrderServiceEventSchema, rabbit)).toEqual({ sent: 1 });
    expect(sent).toEqual([
      expect.objectContaining({ type: 'RefundRequested', orderId: order.id, amountCents: 650 }),
    ]);
    // Sent once only.
    expect(await sendPending(table, OrderServiceEventSchema, rabbit)).toEqual({ sent: 0 });
    expect(await db.outboxEvent.count({ where: { publishedAt: null } })).toBe(0);
  });
});
