import type { Db } from './db.js';
import { paymentEvent } from './events.js';
import { Prisma } from './generated/prisma/client.js';
import type { Payment } from './schemas.js';

// How a pending payment ended.
export type PaymentResult = { status: 'SUCCEEDED' } | { status: 'FAILED'; reason: string };

export interface NewPayment {
  checkoutId: string;
  provider: string;
  providerPaymentId: string;
  amountCents: number;
  // The checkout's pay-by time.
  expiresAt: Date;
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
  // Records how a pending payment ended and, in the same transaction, saves
  // its PaymentSucceeded/PaymentFailed event to the outbox for sending.
  // null when the payment doesn't exist or has already finished.
  complete(id: string, result: PaymentResult): Promise<Payment | null>;
}

const paymentFields = {
  id: true,
  checkoutId: true,
  provider: true,
  amountCents: true,
  currency: true,
  status: true,
  failureReason: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

// Prisma gives Date objects and a plain string currency; the API sends ISO
// 8601 strings, and only SGD exists.
function toApi<T extends { currency: string; expiresAt: Date; createdAt: Date; updatedAt: Date }>(
  row: T,
) {
  return {
    ...row,
    currency: row.currency as 'SGD',
    expiresAt: row.expiresAt.toISOString(),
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

    complete(id, result) {
      // One transaction: the payment's new status and its event are saved
      // together, or neither is. So no event is ever lost or invented.
      return db.$transaction(async (tx) => {
        // `status: 'PENDING'` makes this a compare-and-set: a payment that
        // already finished (e.g. a repeated request) is left alone.
        const { count } = await tx.payment.updateMany({
          where: { id, status: 'PENDING' },
          data: {
            status: result.status,
            failureReason: result.status === 'FAILED' ? result.reason : null,
          },
        });
        if (count === 0) return null;

        const payment = toApi(
          await tx.payment.findUniqueOrThrow({ where: { id }, select: paymentFields }),
        );
        const event = paymentEvent(payment);
        await tx.outboxEvent.create({
          data: { id: event.eventId, type: event.type, payload: event },
        });
        return payment;
      });
    },
  };
}
