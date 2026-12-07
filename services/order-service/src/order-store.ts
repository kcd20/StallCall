import type { Db } from './db.js';
import { formatOrderNumber } from './order-number.js';
import type { CreateOrderBody, Order } from './schemas.js';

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
  };
}
