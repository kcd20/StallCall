import type { Db } from './db.js';
import { Prisma } from './generated/prisma/client.js';
import type { Payment } from './schemas.js';

export interface NewPayment {
  checkoutId: string;
  provider: string;
  providerPaymentId: string;
  amountCents: number;
}

// Everything the routes need from the database. Routes depend on this
// interface, so tests can pass an in-memory fake instead of Postgres.
export interface PaymentStore {
  // The checkout's pending or succeeded payment (there is at most one), or null.
  findActive(checkoutId: string): Promise<Payment | null>;
  // null when the checkout already has a pending or succeeded payment (e.g.
  // another request created one a moment ago): read it with findActive.
  create(payment: NewPayment): Promise<Payment | null>;
  // null when no payment has this id.
  get(id: string): Promise<Payment | null>;
}

const paymentFields = {
  id: true,
  checkoutId: true,
  provider: true,
  amountCents: true,
  currency: true,
  status: true,
  failureReason: true,
  createdAt: true,
  updatedAt: true,
} as const;

// Prisma gives Date objects and a plain string currency; the API sends ISO
// 8601 strings, and only SGD exists.
function toApi<T extends { currency: string; createdAt: Date; updatedAt: Date }>(row: T) {
  return {
    ...row,
    currency: row.currency as 'SGD',
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function createPrismaPaymentStore(db: Db): PaymentStore {
  return {
    async findActive(checkoutId) {
      const row = await db.payment.findFirst({
        where: { checkoutId, status: { in: ['PENDING', 'SUCCEEDED'] } },
        select: paymentFields,
      });
      return row ? toApi(row) : null;
    },

    async create(payment) {
      try {
        const row = await db.payment.create({ data: payment, select: paymentFields });
        return toApi(row);
      } catch (err) {
        // P2002: a unique index refused the row. Here that is
        // payments_one_active_per_checkout (see the init migration).
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return null;
        }
        throw err;
      }
    },

    async get(id) {
      const row = await db.payment.findUnique({ where: { id }, select: paymentFields });
      return row ? toApi(row) : null;
    },
  };
}
