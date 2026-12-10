import { RefundSucceededSchema, type RefundSucceeded } from '@stallcall/shared';
import type { Db } from './db.js';
import { Prisma } from './generated/prisma/client.js';

// One order's money going back (see Refund in schema.prisma).
export interface Refund {
  id: string;
  paymentId: string;
  orderId: string;
  checkoutId: string; // the payment's
  amountCents: number;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  // The payment's id at the provider, which the refund is made against.
  providerPaymentId: string;
}

// What order-service asked for (its RefundRequested event).
export interface RefundRequest {
  orderId: string;
  checkoutId: string;
  amountCents: number;
  reason: string;
}

export type StartRefundResult =
  // Recorded (or already was): ask the provider. Its status says whether it's
  // already done (SUCCEEDED, e.g. a repeated request).
  | { outcome: 'started'; refund: Refund }
  // The checkout has no successful payment to refund from.
  | { outcome: 'no-payment' }
  // It would give back more than was paid, with the refunds already made.
  | { outcome: 'too-much'; paidCents: number; alreadyRefundedCents: number };

// The refunds the consumer needs from the database. It depends on this
// interface, so tests can pass an in-memory fake.
export interface RefundStore {
  // Records a refund for the order, once: asking again for the same order
  // returns the refund already recorded.
  start(request: RefundRequest): Promise<StartRefundResult>;
  // The provider made the refund: marks it SUCCEEDED and, in the same
  // transaction, saves its RefundSucceeded event to the outbox. null if it
  // isn't PENDING any more (finished already, e.g. by a repeated request).
  complete(id: string, providerRefundId: string): Promise<Refund | null>;
}

const refundFields = {
  id: true,
  paymentId: true,
  orderId: true,
  amountCents: true,
  status: true,
  payment: { select: { checkoutId: true, providerPaymentId: true } },
} as const;

type RefundRow = Prisma.RefundGetPayload<{ select: typeof refundFields }>;

function toRefund({ payment, ...row }: RefundRow): Refund {
  return { ...row, checkoutId: payment.checkoutId, providerPaymentId: payment.providerPaymentId };
}

// The event announcing a refund, checked against the shared contract.
export function refundSucceeded(refund: Refund, at: Date): RefundSucceeded {
  return RefundSucceededSchema.parse({
    type: 'RefundSucceeded',
    eventId: crypto.randomUUID(),
    occurredAt: at.toISOString(),
    refundId: refund.id,
    orderId: refund.orderId,
    checkoutId: refund.checkoutId,
    paymentId: refund.paymentId,
    amountCents: refund.amountCents,
    currency: 'SGD',
  });
}

export function createPrismaRefundStore(db: Db): RefundStore {
  return {
    start({ orderId, checkoutId, amountCents, reason }) {
      return db.$transaction(async (tx) => {
        // The checkout's successful payment, locked: two refunds for the same
        // checkout take turns, so they can't both pass the check below.
        const [payment] = await tx.$queryRaw<{ id: string; amount_cents: number }[]>`
          SELECT id, amount_cents FROM payments.payments
          WHERE checkout_id = ${checkoutId}::uuid AND status = 'SUCCEEDED'
          FOR UPDATE`;
        if (!payment) return { outcome: 'no-payment' as const };

        // Asked before (RabbitMQ delivers at least once): the same refund.
        const existing = await tx.refund.findUnique({ where: { orderId }, select: refundFields });
        if (existing) return { outcome: 'started' as const, refund: toRefund(existing) };

        const { _sum } = await tx.refund.aggregate({
          where: { paymentId: payment.id, status: { not: 'FAILED' } },
          _sum: { amountCents: true },
        });
        const alreadyRefundedCents = _sum.amountCents ?? 0;
        if (alreadyRefundedCents + amountCents > payment.amount_cents) {
          return {
            outcome: 'too-much' as const,
            paidCents: payment.amount_cents,
            alreadyRefundedCents,
          };
        }

        const created = await tx.refund.create({
          data: { paymentId: payment.id, orderId, amountCents, reason },
          select: refundFields,
        });
        return { outcome: 'started' as const, refund: toRefund(created) };
      });
    },

    complete(id, providerRefundId) {
      return db.$transaction(async (tx) => {
        // `status: 'PENDING'` makes this a compare-and-set: finished once only.
        const { count } = await tx.refund.updateMany({
          where: { id, status: 'PENDING' },
          data: { status: 'SUCCEEDED', providerRefundId },
        });
        if (count === 0) return null;

        const refund = toRefund(
          await tx.refund.findUniqueOrThrow({ where: { id }, select: refundFields }),
        );
        const event = refundSucceeded(refund, new Date());
        await tx.outboxEvent.create({
          data: { id: event.eventId, type: event.type, payload: event },
        });
        return refund;
      });
    },
  };
}
