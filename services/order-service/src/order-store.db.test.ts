import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './db.js';
import { createPrismaOrderStore, type OrderStore } from './order-store.js';
import { createTestDb, emptyTables, hasTestDb } from './test-db.js';

// These run the real Prisma store against Postgres (see test-db.ts), to check
// what the in-memory fake in app.test.ts can't: SQL, the order-number
// sequence, transactions and the compare-and-set status update.

const STALL = '11111111-1111-4111-8111-111111111111';
const OTHER_STALL = '22222222-2222-4222-8222-222222222222';

function item(dishName: string, unitPriceCents = 450, quantity = 1) {
  return { dishId: crypto.randomUUID(), dishName, unitPriceCents, quantity, notes: '' };
}

describe.skipIf(!hasTestDb)('Prisma order store (Postgres)', () => {
  let db: Db;
  let store: OrderStore;

  beforeAll(() => {
    db = createTestDb();
    store = createPrismaOrderStore(db);
  });

  beforeEach(() => emptyTables(db));

  afterAll(() => db.$disconnect());

  // Places a one-stall checkout (the only way to order) and returns its order.
  async function placeOrder({ stallId = STALL, items = [item('Chicken Rice')] } = {}) {
    const totalCents = items.reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0);
    const checkout = await store.createCheckout({
      customerName: 'Mei Ling',
      totalCents,
      orders: [{ stallId, items, totalCents }],
    });
    return checkout.orders[0]!;
  }

  describe('saving orders', () => {
    it('saves the order with its items and returns it in API shape', async () => {
      const order = await placeOrder({
        items: [item('Teh Peng', 180, 2), { ...item('Chicken Rice'), notes: 'no chilli' }],
      });

      expect(order).toMatchObject({
        stallId: STALL,
        checkoutId: expect.any(String),
        customerName: 'Mei Ling',
        status: 'PENDING_PAYMENT',
        totalCents: 810,
      });
      // Dates come back as ISO strings, not Date objects.
      expect(order.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      // Items are sorted by dish name, whatever order they were sent in.
      expect(order.items.map((i) => [i.dishName, i.quantity, i.notes])).toEqual([
        ['Chicken Rice', 1, 'no chilli'],
        ['Teh Peng', 2, ''],
      ]);
      expect(await store.getOrder(order.id)).toEqual(order);
    });

    it('numbers orders A001, A002, … from the database sequence', async () => {
      const first = await placeOrder();
      const second = await placeOrder({ stallId: OTHER_STALL });
      expect([first.orderNumber, second.orderNumber]).toEqual(['A001', 'A002']);
    });

    it('never hands out the same number to orders placed at the same moment', async () => {
      const orders = await Promise.all(Array.from({ length: 10 }, () => placeOrder()));
      expect(new Set(orders.map((o) => o.orderNumber)).size).toBe(10);
    });
  });

  describe('createCheckout', () => {
    it('saves one order per stall, linked to the checkout, numbered in order', async () => {
      const checkout = await store.createCheckout({
        customerName: 'Mei Ling',
        totalCents: 950,
        orders: [
          { stallId: STALL, items: [item('Chicken Rice')], totalCents: 450 },
          { stallId: OTHER_STALL, items: [item('Laksa', 500)], totalCents: 500 },
        ],
      });

      expect(checkout.totalCents).toBe(950);
      expect(checkout.orders.map((o) => [o.orderNumber, o.stallId, o.totalCents])).toEqual([
        ['A001', STALL, 450],
        ['A002', OTHER_STALL, 500],
      ]);
      for (const order of checkout.orders) {
        expect(order).toMatchObject({ checkoutId: checkout.id, customerName: 'Mei Ling' });
      }
      expect(await store.getCheckout(checkout.id)).toEqual(checkout);
    });

    it('saves nothing when any part fails', async () => {
      const attempt = store.createCheckout({
        customerName: 'Mei Ling',
        totalCents: 950,
        orders: [
          { stallId: STALL, items: [item('Chicken Rice')], totalCents: 450 },
          // Postgres refuses text containing a NUL byte, so this insert fails
          // after the checkout and the first order were already written.
          { stallId: OTHER_STALL, items: [item('Laksa\u0000', 500)], totalCents: 500 },
        ],
      });

      await expect(attempt).rejects.toThrow();
      expect(await db.checkout.count()).toBe(0);
      expect(await db.order.count()).toBe(0);
      expect(await db.orderItem.count()).toBe(0);
    });
  });

  describe('lookups', () => {
    it('returns null for an order or checkout that does not exist', async () => {
      const missing = crypto.randomUUID();
      expect(await store.getOrder(missing)).toBeNull();
      expect(await store.getCheckout(missing)).toBeNull();
    });

    it("lists only the stall's own orders, newest first, optionally by status", async () => {
      const older = await placeOrder();
      await placeOrder({ stallId: OTHER_STALL });
      const newer = await placeOrder();
      await store.updateStatus(newer.id, 'PENDING_PAYMENT', 'RECEIVED');

      const all = await store.listStallOrders(STALL);
      expect(all.map((o) => o.id)).toEqual([newer.id, older.id]);

      const received = await store.listStallOrders(STALL, 'RECEIVED');
      expect(received.map((o) => o.id)).toEqual([newer.id]);
    });
  });

  describe('updateStatus', () => {
    it('changes the status and bumps updatedAt', async () => {
      const order = await placeOrder();
      await new Promise((resolve) => setTimeout(resolve, 5)); // let the clock move on
      const updated = await store.updateStatus(order.id, 'PENDING_PAYMENT', 'RECEIVED');

      expect(updated?.status).toBe('RECEIVED');
      expect(updated!.updatedAt > order.updatedAt).toBe(true);
    });

    it('returns null and changes nothing when the status has already moved on', async () => {
      const order = await placeOrder();
      await store.updateStatus(order.id, 'PENDING_PAYMENT', 'RECEIVED');

      // A second tablet still thinks the order is PENDING_PAYMENT.
      expect(await store.updateStatus(order.id, 'PENDING_PAYMENT', 'CANCELLED')).toBeNull();
      expect((await store.getOrder(order.id))?.status).toBe('RECEIVED');
    });

    it('lets only one of two simultaneous changes win', async () => {
      const order = await placeOrder();
      const results = await Promise.all([
        store.updateStatus(order.id, 'PENDING_PAYMENT', 'RECEIVED'),
        store.updateStatus(order.id, 'PENDING_PAYMENT', 'CANCELLED'),
      ]);
      expect(results.filter((r) => r !== null)).toHaveLength(1);
    });

    it('returns null for an order that does not exist', async () => {
      expect(await store.updateStatus(crypto.randomUUID(), 'RECEIVED', 'PREPARING')).toBeNull();
    });
  });

  describe('markCheckoutPaid', () => {
    function checkout() {
      return store.createCheckout({
        customerName: 'Mei Ling',
        totalCents: 900,
        orders: [
          { stallId: STALL, items: [item('Chicken Rice')], totalCents: 450 },
          { stallId: OTHER_STALL, items: [item('Laksa')], totalCents: 450 },
        ],
      });
    }

    it("moves the checkout's unpaid orders to RECEIVED and returns them", async () => {
      const paid = await checkout();
      const other = await checkout();

      const moved = await store.markCheckoutPaid(paid.id);

      expect(moved?.map((o) => [o.id, o.status])).toEqual(
        paid.orders.map((o) => [o.id, 'RECEIVED']),
      );
      // Whole orders, items and all, ready to announce.
      expect(moved?.[0]?.items).toHaveLength(1);
      // Another customer's checkout is untouched.
      const untouched = await store.getCheckout(other.id);
      expect(untouched?.orders.map((o) => o.status)).toEqual([
        'PENDING_PAYMENT',
        'PENDING_PAYMENT',
      ]);
    });

    it('changes nothing the second time (a duplicate event)', async () => {
      const paid = await checkout();
      await store.markCheckoutPaid(paid.id);
      await store.updateStatus(paid.orders[0]!.id, 'RECEIVED', 'PREPARING');

      expect(await store.markCheckoutPaid(paid.id)).toEqual([]);
      // The stall's progress isn't undone.
      expect((await store.getOrder(paid.orders[0]!.id))?.status).toBe('PREPARING');
    });

    it('moves each order once when the same payment is handled twice at once', async () => {
      const paid = await checkout();

      const results = await Promise.all([
        store.markCheckoutPaid(paid.id),
        store.markCheckoutPaid(paid.id),
      ]);

      expect(results.flatMap((moved) => moved ?? [])).toHaveLength(2);
    });

    it('leaves an order that is no longer awaiting payment alone', async () => {
      const paid = await checkout();
      await store.updateStatus(paid.orders[1]!.id, 'PENDING_PAYMENT', 'CANCELLED');

      const moved = await store.markCheckoutPaid(paid.id);

      expect(moved?.map((o) => o.id)).toEqual([paid.orders[0]!.id]);
      expect((await store.getOrder(paid.orders[1]!.id))?.status).toBe('CANCELLED');
    });

    it('returns null for a checkout that does not exist', async () => {
      expect(await store.markCheckoutPaid(crypto.randomUUID())).toBeNull();
    });
  });
});
