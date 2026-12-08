import type { Db } from './db.js';
import { Prisma } from './generated/prisma/client.js';
import { formatOrderNumber } from './order-number.js';
import type { Checkout, CreateOrderBody, Order, OrderStatus } from './schemas.js';

// What the routes hand the store: the validated body plus the total the
// server worked out.
export interface NewOrder extends CreateOrderBody {
  totalCents: number;
}

// What the routes hand the store for a multi-stall checkout: one order per
// stall with the totals the server worked out.
export interface NewCheckout {
  customerName: string;
  totalCents: number;
  orders: Omit<NewOrder, 'customerName'>[];
}

// Everything the routes need from the database. Routes depend on this
// interface, so tests can pass an in-memory fake instead of Postgres.
export interface OrderStore {
  createOrder(order: NewOrder): Promise<Order>;
  // Creates the checkout and all its orders together: all or nothing.
  createCheckout(checkout: NewCheckout): Promise<Checkout>;
  // null when no checkout has this id.
  getCheckout(id: string): Promise<Checkout | null>;
  // null when no order has this id.
  getOrder(id: string): Promise<Order | null>;
  // Newest first; all statuses when `status` is undefined.
  listStallOrders(stallId: string, status?: OrderStatus): Promise<Order[]>;
  // Changes the status only if it is still `from`. Returns null when it
  // isn't (someone else changed it first) or the order doesn't exist.
  updateStatus(id: string, from: OrderStatus, to: OrderStatus): Promise<Order | null>;
  // The checkout was paid: moves its orders that are still PENDING_PAYMENT to
  // RECEIVED and returns just those. Empty when there were none (e.g. the same
  // payment was already handled); null when no checkout has this id.
  markCheckoutPaid(checkoutId: string): Promise<Order[] | null>;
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
  orders: O[];
}) {
  return { ...row, createdAt: row.createdAt.toISOString(), orders: row.orders.map(toApi) };
}

const checkoutFields = {
  id: true,
  totalCents: true,
  createdAt: true,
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
    async createOrder({ items, ...order }) {
      const orderNumber = (await nextOrderNumbers(1))[0]!;

      // One create call inserts the order and its items together: either all
      // rows are saved or none are.
      const row = await db.order.create({
        data: { ...order, orderNumber, items: { create: items } },
        select: orderFields,
      });
      return toApi(row);
    },

    async createCheckout({ customerName, totalCents, orders }) {
      const numbers = await nextOrderNumbers(orders.length);

      // One nested create: Prisma runs it as a single transaction, so the
      // checkout, every stall's order and every item are saved, or none are.
      // (Sequence numbers used by a failed attempt are skipped, which is fine.)
      const row = await db.checkout.create({
        data: {
          totalCents,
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

    async listStallOrders(stallId, status) {
      const rows = await db.order.findMany({
        // Only filter by status when one was asked for.
        where: status ? { stallId, status } : { stallId },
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
      // One UPDATE … WHERE status = 'PENDING_PAYMENT' … RETURNING. If the same
      // payment is handled twice at once, Postgres lets only one of them change
      // each row, so each order is moved (and announced) once.
      const moved = await db.order.updateManyAndReturn({
        where: { checkoutId, status: 'PENDING_PAYMENT' },
        data: { status: 'RECEIVED' },
        select: { id: true },
      });
      if (moved.length === 0) {
        const exists = await db.checkout.count({ where: { id: checkoutId } });
        return exists ? [] : null;
      }
      const rows = await db.order.findMany({
        where: { id: { in: moved.map((o) => o.id) } },
        select: orderFields,
        orderBy: { orderNumber: 'asc' },
      });
      return rows.map(toApi);
    },
  };
}
