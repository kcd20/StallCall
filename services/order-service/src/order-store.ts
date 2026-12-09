import type { Db } from './db.js';
import { Prisma } from './generated/prisma/client.js';
import { formatOrderNumber } from './order-number.js';
import type { PricedOrder } from './menu-check.js';
import type { Checkout, Order, OrderStatus } from './schemas.js';

// One stall's part of a new checkout, priced from menu-service's menu.
export type NewStallOrder = PricedOrder;

// What the routes hand the store for a checkout: one order per stall, with
// the totals the server worked out.
export interface NewCheckout {
  customerName: string;
  totalCents: number;
  // Pay by this time, or the orders are cancelled.
  expiresAt: Date;
  orders: NewStallOrder[];
}

// What happened when a checkout's payment came in.
export type MarkPaidResult =
  // Its unpaid orders moved to RECEIVED: these ones. Empty when there were
  // none, e.g. the same payment was already handled.
  | { outcome: 'paid'; moved: Order[] }
  // Too late: the checkout had already expired and its orders were cancelled.
  | { outcome: 'expired' }
  | { outcome: 'not-found' };

// Everything the routes need from the database. Routes depend on this
// interface, so tests can pass an in-memory fake instead of Postgres.
export interface OrderStore {
  // Creates the checkout and all its orders together: all or nothing.
  createCheckout(checkout: NewCheckout): Promise<Checkout>;
  // null when no checkout has this id.
  getCheckout(id: string): Promise<Checkout | null>;
  // null when no order has this id.
  getOrder(id: string): Promise<Order | null>;
  // Newest first; all statuses when `status` is undefined. Only orders placed
  // at or after `since`, when given.
  listStallOrders(stallId: string, status?: OrderStatus, since?: Date): Promise<Order[]>;
  // Changes the status only if it is still `from`. Returns null when it
  // isn't (someone else changed it first) or the order doesn't exist.
  updateStatus(id: string, from: OrderStatus, to: OrderStatus): Promise<Order | null>;
  // The checkout was paid: moves its orders that are still PENDING_PAYMENT to
  // RECEIVED, unless the checkout has expired.
  markCheckoutPaid(checkoutId: string): Promise<MarkPaidResult>;
  // Nobody paid in time: for checkouts whose deadline passed before `cutoff`,
  // cancels their unpaid orders and marks them expired. Returns the cancelled
  // orders. Handles at most `limit` checkouts per call.
  expireCheckouts(cutoff: Date, limit?: number): Promise<Order[]>;
}

const orderFields = {
  id: true,
  checkoutId: true,
  orderNumber: true,
  stallId: true,
  customerName: true,
  status: true,
  totalCents: true,
  createdAt: true,
  updatedAt: true,
  items: {
    select: {
      id: true,
      dishId: true,
      dishName: true,
      unitPriceCents: true,
      quantity: true,
      notes: true,
    },
    orderBy: { dishName: 'asc' },
  },
} as const;

// Prisma gives Date objects; the API sends ISO 8601 strings in UTC,
// e.g. "2026-12-07T06:48:00.000Z".
function toApi<T extends { createdAt: Date; updatedAt: Date }>(row: T) {
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

function checkoutToApi<O extends { createdAt: Date; updatedAt: Date }>(row: {
  id: string;
  totalCents: number;
  createdAt: Date;
  expiresAt: Date;
  expiredAt: Date | null;
  orders: O[];
}) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    expiredAt: row.expiredAt?.toISOString() ?? null,
    orders: row.orders.map(toApi),
  };
}

const checkoutFields = {
  id: true,
  totalCents: true,
  createdAt: true,
  expiresAt: true,
  expiredAt: true,
  // Order numbers are handed out in request order, so this keeps that order
  // (except across the Z999 → A001 wrap, which only affects display order).
  orders: { select: orderFields, orderBy: { orderNumber: 'asc' } },
} as const;

export function createPrismaOrderStore(db: Db): OrderStore {
  // The next `count` order numbers, from the sequence created in the
  // order_number_sequence migration. Postgres returns bigints.
  async function nextOrderNumbers(count: number): Promise<string[]> {
    const rows = await db.$queryRaw<{ value: bigint }[]>`
      SELECT nextval('orders.order_number_seq') AS value FROM generate_series(1, ${count})`;
    return rows.map((row) => formatOrderNumber(Number(row.value))).sort();
  }

  return {
    async createCheckout({ customerName, totalCents, expiresAt, orders }) {
      const numbers = await nextOrderNumbers(orders.length);

      // One nested create: Prisma runs it as a single transaction, so the
      // checkout, every stall's order and every item are saved, or none are.
      // (Sequence numbers used by a failed attempt are skipped, which is fine.)
      const row = await db.checkout.create({
        data: {
          totalCents,
          expiresAt,
          orders: {
            create: orders.map(({ items, ...order }, i) => ({
              ...order,
              customerName,
              orderNumber: numbers[i]!,
              items: { create: items },
            })),
          },
        },
        select: checkoutFields,
      });
      return checkoutToApi(row);
    },

    async getCheckout(id) {
      const row = await db.checkout.findUnique({ where: { id }, select: checkoutFields });
      return row ? checkoutToApi(row) : null;
    },

    async getOrder(id) {
      const row = await db.order.findUnique({ where: { id }, select: orderFields });
      return row ? toApi(row) : null;
    },

    async listStallOrders(stallId, status, since) {
      const rows = await db.order.findMany({
        // Only filter by status or age when asked to.
        where: {
          stallId,
          ...(status ? { status } : {}),
          ...(since ? { createdAt: { gte: since } } : {}),
        },
        select: orderFields,
        orderBy: { createdAt: 'desc' },
      });
      return rows.map(toApi);
    },

    async updateStatus(id, from, to) {
      try {
        // `status: from` in the WHERE makes this a compare-and-set: if another
        // request changed the status since we read it, no row matches and
        // Prisma throws P2025 instead of overwriting their change.
        const row = await db.order.update({
          where: { id, status: from },
          data: { status: to },
          select: orderFields,
        });
        return toApi(row);
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
          return null;
        }
        throw err;
      }
    },

    async markCheckoutPaid(checkoutId) {
      return db.$transaction(async (tx) => {
        // Lock the checkout first, as expireCheckouts does: whichever comes
        // first finishes before the other starts, so a checkout ends up either
        // paid or expired, never some orders of each.
        const [checkout] = await tx.$queryRaw<{ expired_at: Date | null }[]>`
          SELECT expired_at FROM orders.checkouts WHERE id = ${checkoutId}::uuid FOR UPDATE`;
        if (!checkout) return { outcome: 'not-found' as const };
        if (checkout.expired_at) return { outcome: 'expired' as const };

        // Only orders still awaiting payment: if the same payment is handled
        // twice, the second finds none, so each order moves (and is announced) once.
        const moved = await tx.order.updateManyAndReturn({
          where: { checkoutId, status: 'PENDING_PAYMENT' },
          data: { status: 'RECEIVED' },
          select: { id: true },
        });
        const rows = await tx.order.findMany({
          where: { id: { in: moved.map((o) => o.id) } },
          select: orderFields,
          orderBy: { orderNumber: 'asc' },
        });
        return { outcome: 'paid' as const, moved: rows.map(toApi) };
      });
    },

    async expireCheckouts(cutoff, limit = 100) {
      return db.$transaction(async (tx) => {
        // Unexpired checkouts past the cutoff that still have unpaid orders.
        // SKIP LOCKED passes over any a payment is handling right now (it gets
        // its turn next round, if it's still unpaid), and lets several copies
        // of order-service run this at once without doing the same work.
        const due = await tx.$queryRaw<{ id: string }[]>`
          SELECT c.id FROM orders.checkouts c
          WHERE c.expired_at IS NULL
            AND c.expires_at < ${cutoff}
            AND EXISTS (
              SELECT 1 FROM orders.orders o
              WHERE o.checkout_id = c.id AND o.status = 'PENDING_PAYMENT'
            )
          ORDER BY c.expires_at
          LIMIT ${limit}
          FOR UPDATE OF c SKIP LOCKED`;
        if (due.length === 0) return [];
        const ids = due.map((c) => c.id);

        await tx.checkout.updateMany({
          where: { id: { in: ids } },
          data: { expiredAt: new Date() },
        });
        const cancelled = await tx.order.updateManyAndReturn({
          where: { checkoutId: { in: ids }, status: 'PENDING_PAYMENT' },
          data: { status: 'CANCELLED' },
          select: { id: true },
        });
        const rows = await tx.order.findMany({
          where: { id: { in: cancelled.map((o) => o.id) } },
          select: orderFields,
          orderBy: { orderNumber: 'asc' },
        });
        return rows.map(toApi);
      });
    },
  };
}
