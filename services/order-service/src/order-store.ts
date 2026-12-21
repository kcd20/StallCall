import type { Db } from './db.js';
import { REFUND_REASONS, refundRequested } from './events.js';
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

// What happened when a checkout's payment came in. `refunded`: the ids of
// orders that were already cancelled, so the payment for them goes back (a
// RefundRequested for each is now in the outbox). Empty when none, or when the
// same payment was already handled.
export type MarkPaidResult =
  // Its unpaid orders moved to RECEIVED: these ones. Empty when there were
  // none, e.g. the same payment was already handled.
  | { outcome: 'paid'; moved: Order[]; refunded: string[] }
  // Too late: the checkout had already expired and its orders were cancelled,
  // so the whole payment is refunded.
  | { outcome: 'expired'; refunded: string[] }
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
  // Newest first; only orders with one of `statuses`, or all statuses when
  // undefined. Only orders placed at or after `since`, when given.
  listStallOrders(
    stallId: string,
    statuses?: readonly OrderStatus[],
    since?: Date,
  ): Promise<Order[]>;
  // Changes the status only if it is still `from`. Returns null when it
  // isn't (someone else changed it first) or the order doesn't exist.
  // Cancelling a paid order also requests its refund, in the same transaction.
  updateStatus(id: string, from: OrderStatus, to: OrderStatus): Promise<Order | null>;
  // The checkout was paid: moves its orders that are still PENDING_PAYMENT to
  // RECEIVED, unless the checkout has expired. Any of its orders that were
  // cancelled before the payment arrived get a refund requested.
  markCheckoutPaid(checkoutId: string): Promise<MarkPaidResult>;
  // How many orders each stall has waiting for it (received or being
  // prepared), placed at or after `since`. Stalls with none are left out.
  queueSizes(since: Date): Promise<{ stallId: string; ordersInQueue: number }[]>;
  // How many of the stall's waiting orders were placed before this one (and
  // at or after `since`). null when no order has this id.
  ordersAhead(orderId: string, since: Date): Promise<number | null>;
  // payment-service refunded the order: its refund goes from PENDING to
  // REFUNDED. false when it wasn't PENDING (unknown order, or already done).
  markRefunded(orderId: string): Promise<boolean>;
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
  refundStatus: true,
  refundedAt: true,
} as const;

// Prisma gives Date objects; the API sends ISO 8601 strings in UTC,
// e.g. "2026-12-07T06:48:00.000Z". The refund columns become one `refund`
// (null when none is owed): always the order's whole total.
interface OrderRow {
  createdAt: Date;
  updatedAt: Date;
  totalCents: number;
  refundStatus: 'PENDING' | 'REFUNDED' | null;
  refundedAt: Date | null;
}

function toApi<T extends OrderRow>({ refundStatus, refundedAt, ...row }: T) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    refund: refundStatus
      ? {
          status: refundStatus,
          amountCents: row.totalCents,
          refundedAt: refundedAt?.toISOString() ?? null,
        }
      : null,
  };
}

function checkoutToApi<O extends OrderRow>(row: {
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
    orders: row.orders.map((order) => toApi(order)),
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

type Tx = Prisma.TransactionClient;

// A stall's queue: orders it has, but hasn't finished yet.
const QUEUE_STATUSES: OrderStatus[] = ['RECEIVED', 'PREPARING'];

// Marks the order's refund PENDING and saves its RefundRequested to the
// outbox, inside the caller's transaction: the refund is requested if and only
// if the change that made it owed is saved.
async function requestRefund(
  tx: Tx,
  order: { id: string; checkoutId: string; totalCents: number },
  reason: string,
) {
  await tx.order.update({ where: { id: order.id }, data: { refundStatus: 'PENDING' } });
  const event = refundRequested(order, reason, new Date());
  await tx.outboxEvent.create({ data: { id: event.eventId, type: event.type, payload: event } });
}

// A payment for `checkoutId` has arrived: every order of it that is already
// cancelled, and has no refund yet, is owed its money back. Returns their ids.
// `refundStatus: null` makes a repeated payment event request nothing twice.
async function refundCancelledOrders(tx: Tx, checkoutId: string, reason: string) {
  const owed = await tx.order.findMany({
    where: { checkoutId, status: 'CANCELLED', refundStatus: null },
    select: { id: true, totalCents: true },
    orderBy: { orderNumber: 'asc' },
  });
  for (const order of owed) await requestRefund(tx, { ...order, checkoutId }, reason);
  return owed.map((order) => order.id);
}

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

    async listStallOrders(stallId, statuses, since) {
      const rows = await db.order.findMany({
        // Only filter by status or age when asked to.
        where: {
          stallId,
          ...(statuses ? { status: { in: [...statuses] } } : {}),
          ...(since ? { createdAt: { gte: since } } : {}),
        },
        select: orderFields,
        orderBy: { createdAt: 'desc' },
      });
      return rows.map(toApi);
    },

    async updateStatus(id, from, to) {
      return db.$transaction(async (tx) => {
        // `status: from` in the WHERE makes this a compare-and-set: if another
        // request changed the status since we read it, no row matches and
        // nothing is overwritten.
        const { count } = await tx.order.updateMany({
          where: { id, status: from },
          data: { status: to },
        });
        if (count === 0) return null;

        // Cancelling an order that was paid for (anything past
        // PENDING_PAYMENT): its money goes back. Orders placed outside a
        // checkout were never paid through payment-service, so nothing to refund.
        if (to === 'CANCELLED' && from !== 'PENDING_PAYMENT') {
          const { checkoutId, totalCents } = await tx.order.findUniqueOrThrow({
            where: { id },
            select: { checkoutId: true, totalCents: true },
          });
          if (checkoutId) {
            await requestRefund(
              tx,
              { id, checkoutId, totalCents },
              REFUND_REASONS.cancelledByStall,
            );
          }
        }
        // Read after any refund, so the answer shows it.
        return toApi(await tx.order.findUniqueOrThrow({ where: { id }, select: orderFields }));
      });
    },

    async markCheckoutPaid(checkoutId) {
      return db.$transaction(async (tx) => {
        // Lock the checkout first, as expireCheckouts does: whichever comes
        // first finishes before the other starts, so a checkout ends up either
        // paid or expired, never some orders of each.
        const [checkout] = await tx.$queryRaw<{ expired_at: Date | null }[]>`
          SELECT expired_at FROM orders.checkouts WHERE id = ${checkoutId}::uuid FOR UPDATE`;
        if (!checkout) return { outcome: 'not-found' as const };
        if (checkout.expired_at) {
          // The orders were cancelled for not being paid in time, but the
          // payment went through after all: it all goes back.
          const refunded = await refundCancelledOrders(
            tx,
            checkoutId,
            REFUND_REASONS.paidAfterExpiry,
          );
          return { outcome: 'expired' as const, refunded };
        }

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
        // e.g. a stall cancelled one of the orders while the customer was paying.
        const refunded = await refundCancelledOrders(
          tx,
          checkoutId,
          REFUND_REASONS.paidAfterCancel,
        );
        return { outcome: 'paid' as const, moved: rows.map(toApi), refunded };
      });
    },

    async queueSizes(since) {
      const groups = await db.order.groupBy({
        by: ['stallId'],
        where: { status: { in: QUEUE_STATUSES }, createdAt: { gte: since } },
        _count: { _all: true },
        orderBy: { stallId: 'asc' },
      });
      return groups.map((group) => ({ stallId: group.stallId, ordersInQueue: group._count._all }));
    },

    async ordersAhead(orderId, since) {
      const order = await db.order.findUnique({
        where: { id: orderId },
        select: { stallId: true, createdAt: true },
      });
      if (!order) return null;
      return db.order.count({
        where: {
          stallId: order.stallId,
          status: { in: QUEUE_STATUSES },
          createdAt: { gte: since, lt: order.createdAt },
        },
      });
    },

    async markRefunded(orderId) {
      const { count } = await db.order.updateMany({
        where: { id: orderId, refundStatus: 'PENDING' },
        data: { refundStatus: 'REFUNDED', refundedAt: new Date() },
      });
      return count === 1;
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
