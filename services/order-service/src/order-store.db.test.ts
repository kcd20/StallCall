import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './db.js';
import { createPrismaOrderStore, type OrderStore } from './order-store.js';
import type { Order } from './schemas.js';
import { createTestDb, emptyTables, hasTestDb } from './test-db.js';

// These run the real Prisma store against Postgres (see test-db.ts), to check
// what the in-memory fake in app.test.ts can't: SQL, the order-number
// sequence, transactions and the compare-and-set status update.

const STALL = '11111111-1111-4111-8111-111111111111';

// Deadlines: one still ahead, and one that has passed.
const inAWhile = () => new Date(Date.now() + 15 * 60_000);
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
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
      expiresAt: inAWhile(),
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
        refund: null,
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
        expiresAt: inAWhile(),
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
        expiresAt: inAWhile(),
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

      const received = await store.listStallOrders(STALL, ['RECEIVED']);
      expect(received.map((o) => o.id)).toEqual([newer.id]);
    });

    it('lists orders with any of several statuses', async () => {
      const unpaid = await placeOrder();
      const received = await placeOrder();
      await store.updateStatus(received.id, 'PENDING_PAYMENT', 'RECEIVED');
      const cancelled = await placeOrder();
      await store.updateStatus(cancelled.id, 'PENDING_PAYMENT', 'CANCELLED');

      const some = await store.listStallOrders(STALL, ['RECEIVED', 'CANCELLED']);
      expect(some.map((o) => o.id)).toEqual([cancelled.id, received.id]);
      expect(some.map((o) => o.id)).not.toContain(unpaid.id);
      expect(await store.listStallOrders(STALL, [])).toEqual([]);
    });
  });

  describe('queues', () => {
    // A paid order at `stallId`, placed `minutesAgo` minutes ago.
    async function waitingOrder(stallId: string, minutesAgo: number) {
      const order = await placeOrder({ stallId });
      await store.markCheckoutPaid(order.checkoutId!);
      await db.order.update({
        where: { id: order.id },
        data: { createdAt: minutesAgo === 0 ? new Date() : minutesAgo_(minutesAgo) },
      });
      return order;
    }
    const minutesAgo_ = (m: number) => new Date(Date.now() - m * 60_000);
    const threeHoursAgo = () => minutesAgo_(180);

    it('counts orders received or being prepared, per stall, within the window', async () => {
      const cooking = await waitingOrder(STALL, 10);
      await store.updateStatus(cooking.id, 'RECEIVED', 'PREPARING');
      await waitingOrder(STALL, 5);
      await waitingOrder(OTHER_STALL, 5);
      await waitingOrder(STALL, 240); // long abandoned: outside the window
      const ready = await waitingOrder(STALL, 1);
      await store.updateStatus(ready.id, 'RECEIVED', 'PREPARING');
      await store.updateStatus(ready.id, 'PREPARING', 'READY');
      await placeOrder(); // unpaid

      expect(await store.queueSizes(threeHoursAgo())).toEqual(
        [
          { stallId: STALL, ordersInQueue: 2 },
          { stallId: OTHER_STALL, ordersInQueue: 1 },
        ].sort((a, b) => a.stallId.localeCompare(b.stallId)),
      );
    });

    it("counts only the same stall's waiting orders placed earlier as ahead", async () => {
      await waitingOrder(STALL, 10);
      await waitingOrder(OTHER_STALL, 9);
      const mine = await waitingOrder(STALL, 5);
      await waitingOrder(STALL, 1); // placed after mine: behind

      expect(await store.ordersAhead(mine.id, threeHoursAgo())).toBe(1);
      expect(await store.ordersAhead(crypto.randomUUID(), threeHoursAgo())).toBeNull();
    });
  });

  describe('listStallOrders since', () => {
    it('leaves out orders placed before the cutoff, alone or with a status filter', async () => {
      const old = await placeOrder();
      await db.order.update({
        where: { id: old.id },
        data: { createdAt: new Date(Date.now() - 4 * 60 * 60_000) },
      });
      const recent = await placeOrder();
      const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60_000);

      const all = await store.listStallOrders(STALL, undefined, threeHoursAgo);
      expect(all.map((o) => o.id)).toEqual([recent.id]);
      const pending = await store.listStallOrders(STALL, ['PENDING_PAYMENT'], threeHoursAgo);
      expect(pending.map((o) => o.id)).toEqual([recent.id]);
      // Without a cutoff, both.
      expect((await store.listStallOrders(STALL)).map((o) => o.id)).toEqual([recent.id, old.id]);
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

  // A two-stall checkout, unpaid, to be paid by `expiresAt`.
  function checkout(expiresAt = inAWhile()) {
    return store.createCheckout({
      customerName: 'Mei Ling',
      totalCents: 900,
      expiresAt,
      orders: [
        { stallId: STALL, items: [item('Chicken Rice')], totalCents: 450 },
        { stallId: OTHER_STALL, items: [item('Laksa')], totalCents: 450 },
      ],
    });
  }

  const statusesOf = async (id: string) =>
    (await store.getCheckout(id))?.orders.map((o) => o.status);

  // The orders a payment moved, or a description of why it moved none.
  async function pay(id: string) {
    const result = await store.markCheckoutPaid(id);
    return result.outcome === 'paid' ? result.moved : result.outcome;
  }

  describe('markCheckoutPaid', () => {
    it("moves the checkout's unpaid orders to RECEIVED and returns them", async () => {
      const paid = await checkout();
      const other = await checkout();

      const moved = (await pay(paid.id)) as Order[];

      expect(moved.map((o) => [o.id, o.status])).toEqual(
        paid.orders.map((o) => [o.id, 'RECEIVED']),
      );
      // Whole orders, items and all, ready to announce.
      expect(moved[0]?.items).toHaveLength(1);
      // Another customer's checkout is untouched.
      expect(await statusesOf(other.id)).toEqual(['PENDING_PAYMENT', 'PENDING_PAYMENT']);
    });

    it('changes nothing the second time (a duplicate event)', async () => {
      const paid = await checkout();
      await pay(paid.id);
      await store.updateStatus(paid.orders[0]!.id, 'RECEIVED', 'PREPARING');

      expect(await pay(paid.id)).toEqual([]);
      // The stall's progress isn't undone.
      expect((await store.getOrder(paid.orders[0]!.id))?.status).toBe('PREPARING');
    });

    it('moves each order once when the same payment is handled twice at once', async () => {
      const paid = await checkout();

      const results = await Promise.all([pay(paid.id), pay(paid.id)]);

      expect(results.flat()).toHaveLength(2);
    });

    it('leaves an order that is no longer awaiting payment alone', async () => {
      const paid = await checkout();
      await store.updateStatus(paid.orders[1]!.id, 'PENDING_PAYMENT', 'CANCELLED');

      const moved = (await pay(paid.id)) as Order[];

      expect(moved.map((o) => o.id)).toEqual([paid.orders[0]!.id]);
      expect((await store.getOrder(paid.orders[1]!.id))?.status).toBe('CANCELLED');
    });

    it('still sends the orders on when the deadline passed but they are not cancelled yet', async () => {
      // Paid just in time; the event arrived during the grace period.
      const late = await checkout(minutesAgo(1));

      expect(await pay(late.id)).toHaveLength(2);
      expect(await statusesOf(late.id)).toEqual(['RECEIVED', 'RECEIVED']);
    });

    it('says so, and changes nothing, when the checkout has already expired', async () => {
      const expired = await checkout(minutesAgo(10));
      await store.expireCheckouts(new Date());

      expect(await pay(expired.id)).toBe('expired');
      expect(await statusesOf(expired.id)).toEqual(['CANCELLED', 'CANCELLED']);
    });

    it('says so for a checkout that does not exist', async () => {
      expect(await pay(crypto.randomUUID())).toBe('not-found');
    });
  });

  describe('refunds', () => {
    // What the outbox holds: the events waiting to be sent, oldest first.
    const outbox = async () =>
      (await db.outboxEvent.findMany({ orderBy: { createdAt: 'asc' } })).map((row) => row.payload);
    const refundOf = async (id: string) =>
      (await db.order.findUnique({ where: { id }, select: { refundStatus: true } }))?.refundStatus;

    it('requests a refund, with the change, when a stall cancels a paid order', async () => {
      const paid = await checkout();
      await pay(paid.id);
      const order = paid.orders[0]!;

      const cancelled = await store.updateStatus(order.id, 'RECEIVED', 'CANCELLED');

      // The answer (what the stall's board gets back) shows the refund owed.
      expect(cancelled?.refund).toEqual({ status: 'PENDING', amountCents: 450, refundedAt: null });
      expect(await refundOf(order.id)).toBe('PENDING');
      expect(await outbox()).toEqual([
        expect.objectContaining({
          type: 'RefundRequested',
          orderId: order.id,
          checkoutId: paid.id,
          amountCents: 450, // this stall's order only, not the whole checkout
          currency: 'SGD',
          reason: 'Cancelled by the stall',
        }),
      ]);
      // The other stall's order is untouched.
      expect(await refundOf(paid.orders[1]!.id)).toBeNull();
    });

    it('requests nothing when an unpaid order is cancelled', async () => {
      const unpaid = await checkout();

      await store.updateStatus(unpaid.orders[0]!.id, 'PENDING_PAYMENT', 'CANCELLED');

      expect(await refundOf(unpaid.orders[0]!.id)).toBeNull();
      expect(await outbox()).toEqual([]);
    });

    it('requests nothing when the cancel loses to another change', async () => {
      const paid = await checkout();
      await pay(paid.id);
      const order = paid.orders[0]!;
      await store.updateStatus(order.id, 'RECEIVED', 'PREPARING');

      // Read as RECEIVED a moment ago, but it is PREPARING now: refused.
      expect(await store.updateStatus(order.id, 'RECEIVED', 'CANCELLED')).toBeNull();
      expect(await outbox()).toEqual([]);
    });

    it('refunds every order once when the payment arrives after the checkout expired', async () => {
      const expired = await checkout(minutesAgo(10));
      await store.expireCheckouts(new Date());

      const result = await store.markCheckoutPaid(expired.id);

      const ids = expired.orders.map((o) => o.id);
      expect(result).toEqual({ outcome: 'expired', refunded: ids });
      expect(await outbox()).toEqual(
        ids.map((orderId) =>
          expect.objectContaining({ orderId, reason: 'Paid after the checkout expired' }),
        ),
      );
      // The same payment event again: nothing more.
      expect(await store.markCheckoutPaid(expired.id)).toEqual({
        outcome: 'expired',
        refunded: [],
      });
      expect(await outbox()).toHaveLength(2);
    });

    it('refunds an order cancelled before the payment arrived, and sends the rest on', async () => {
      const both = await checkout();
      const [kept, cancelled] = both.orders as [Order, Order];
      await store.updateStatus(cancelled.id, 'PENDING_PAYMENT', 'CANCELLED');

      const result = await store.markCheckoutPaid(both.id);

      expect(result).toMatchObject({ outcome: 'paid', refunded: [cancelled.id] });
      expect(result.outcome === 'paid' && result.moved.map((o) => o.id)).toEqual([kept.id]);
      expect(await outbox()).toEqual([
        expect.objectContaining({
          orderId: cancelled.id,
          reason: 'Cancelled before the payment arrived',
        }),
      ]);
    });

    it('marks a requested refund done, once', async () => {
      const paid = await checkout();
      await pay(paid.id);
      const order = paid.orders[0]!;
      await store.updateStatus(order.id, 'RECEIVED', 'CANCELLED');

      // The API shows it on its way, then done.
      expect((await store.getOrder(order.id))?.refund).toEqual({
        status: 'PENDING',
        amountCents: 450,
        refundedAt: null,
      });
      expect(await store.markRefunded(order.id)).toBe(true);
      expect((await store.getOrder(order.id))?.refund).toEqual({
        status: 'REFUNDED',
        amountCents: 450,
        refundedAt: expect.stringMatching(/Z$/),
      });
      // Also in its checkout.
      const inCheckout = (await store.getCheckout(paid.id))?.orders.find((o) => o.id === order.id);
      expect(inCheckout?.refund?.status).toBe('REFUNDED');
      // Again (delivered twice), or for an order with no refund owed: nothing.
      expect(await store.markRefunded(order.id)).toBe(false);
      expect(await store.markRefunded(paid.orders[1]!.id)).toBe(false);
      expect(await refundOf(paid.orders[1]!.id)).toBeNull();
    });

    it('does not request a second refund when the payment event comes again', async () => {
      const paid = await checkout();
      await pay(paid.id);
      await store.updateStatus(paid.orders[0]!.id, 'RECEIVED', 'CANCELLED');

      expect(await store.markCheckoutPaid(paid.id)).toEqual({
        outcome: 'paid',
        moved: [],
        refunded: [],
      });
      expect(await outbox()).toHaveLength(1);
    });
  });

  describe('expireCheckouts', () => {
    it('cancels the unpaid orders of checkouts past the cutoff and marks them expired', async () => {
      const overdue = await checkout(minutesAgo(10));
      const inGrace = await checkout(minutesAgo(2));
      const payable = await checkout();

      const cancelled = await store.expireCheckouts(minutesAgo(5));

      expect(cancelled.map((o) => [o.id, o.status])).toEqual(
        overdue.orders.map((o) => [o.id, 'CANCELLED']),
      );
      const after = await store.getCheckout(overdue.id);
      expect(after?.expiredAt).toEqual(expect.stringMatching(/Z$/));
      expect(after?.expiresAt).toBe(overdue.expiresAt);
      // Still within the grace period, or not due yet: untouched.
      for (const { id } of [inGrace, payable]) {
        expect(await statusesOf(id)).toEqual(['PENDING_PAYMENT', 'PENDING_PAYMENT']);
        expect((await store.getCheckout(id))?.expiredAt).toBeNull();
      }
    });

    it('leaves paid checkouts alone, however old', async () => {
      const paid = await checkout(minutesAgo(10));
      await pay(paid.id);

      expect(await store.expireCheckouts(new Date())).toEqual([]);
      expect(await statusesOf(paid.id)).toEqual(['RECEIVED', 'RECEIVED']);
      expect((await store.getCheckout(paid.id))?.expiredAt).toBeNull();
    });

    it('expires a checkout only once', async () => {
      await checkout(minutesAgo(10));
      await store.expireCheckouts(new Date());

      expect(await store.expireCheckouts(new Date())).toEqual([]);
    });

    it('handles at most `limit` checkouts per call, oldest deadline first', async () => {
      const newer = await checkout(minutesAgo(10));
      const older = await checkout(minutesAgo(20));

      const first = await store.expireCheckouts(new Date(), 1);

      expect(first.map((o) => o.checkoutId)).toEqual([older.id, older.id]);
      expect((await store.expireCheckouts(new Date(), 1)).map((o) => o.checkoutId)).toEqual([
        newer.id,
        newer.id,
      ]);
    });

    it('never leaves a checkout half paid, half expired when both happen at once', async () => {
      // Run the race many times. Whichever wins, the checkout ends up wholly
      // one or the other, and the payment is told which.
      for (let i = 0; i < 50; i++) {
        const raced = await checkout(minutesAgo(10));

        const [paid] = await Promise.all([pay(raced.id), store.expireCheckouts(new Date())]);

        const after = await store.getCheckout(raced.id);
        if (paid === 'expired') {
          expect(after?.orders.map((o) => o.status)).toEqual(['CANCELLED', 'CANCELLED']);
          expect(after?.expiredAt).not.toBeNull();
        } else {
          // Paid first: both orders moved, and the checkout is not marked expired.
          expect(paid).toHaveLength(2);
          expect(after?.orders.map((o) => o.status)).toEqual(['RECEIVED', 'RECEIVED']);
          expect(after?.expiredAt).toBeNull();
        }
        await emptyTables(db);
      }
    });
  });
});
