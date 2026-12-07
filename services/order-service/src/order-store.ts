import type { Db } from './db.js';
import { Prisma } from './generated/prisma/client.js';
import { formatOrderNumber } from './order-number.js';
import type { CreateOrderBody, Order, OrderStatus } from './schemas.js';

// What the routes hand the store: the validated body plus the total the
// server worked out.
export interface NewOrder extends CreateOrderBody {
  totalCents: number;
}

// Everything the routes need from the database. Routes depend on this
// interface, so tests can pass an in-memory fake instead of Postgres.
export interface OrderStore {
  createOrder(order: NewOrder): Promise<Order>;
  // null when no order has this id.
  getOrder(id: string): Promise<Order | null>;
  // Newest first; all statuses when `status` is undefined.
  listStallOrders(stallId: string, status?: OrderStatus): Promise<Order[]>;
  // Changes the status only if it is still `from`. Returns null when it
  // isn't (someone else changed it first) or the order doesn't exist.
  updateStatus(id: string, from: OrderStatus, to: OrderStatus): Promise<Order | null>;
}

const orderFields = {
  id: true,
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

export function createPrismaOrderStore(db: Db): OrderStore {
  return {
    async createOrder({ items, ...order }) {
      // Next value from the sequence created in the order_number_sequence
      // migration. Postgres returns it as a bigint.
      const rows = await db.$queryRaw<{ value: bigint }[]>`
        SELECT nextval('orders.order_number_seq') AS value`;
      const orderNumber = formatOrderNumber(Number(rows[0]!.value));

      // One create call inserts the order and its items together: either all
      // rows are saved or none are.
      const row = await db.order.create({
        data: { ...order, orderNumber, items: { create: items } },
        select: orderFields,
      });
      return toApi(row);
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
  };
}
