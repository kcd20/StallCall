import {
  PaymentFailedSchema,
  PaymentSucceededSchema,
  type PaymentFailed,
  type PaymentSucceeded,
} from '@stallcall/shared';
import type { Payment } from './schemas.js';

export type PaymentEvent = PaymentSucceeded | PaymentFailed;

// The event announcing a finished payment, checked against the shared
// contract before it is saved for sending.
export function paymentEvent(payment: Payment): PaymentEvent {
  const common = {
    eventId: crypto.randomUUID(),
    // When the payment finished, not when the event gets sent.
    occurredAt: payment.updatedAt,
    checkoutId: payment.checkoutId,
    paymentId: payment.id,
    amountCents: payment.amountCents,
    currency: payment.currency,
  };
  switch (payment.status) {
    case 'SUCCEEDED':
      return PaymentSucceededSchema.parse({ ...common, type: 'PaymentSucceeded' });
    case 'FAILED':
      return PaymentFailedSchema.parse({
        ...common,
        type: 'PaymentFailed',
        reason: payment.failureReason,
      });
    case 'PENDING':
      throw new Error('A pending payment has no result to announce yet');
  }
}
