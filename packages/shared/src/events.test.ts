import { describe, expect, it } from 'vitest';
import {
  OrderStatusChangedSchema,
  PaymentFailedSchema,
  PaymentSucceededSchema,
  StallCallEventSchema,
} from './events.js';

const placed = {
  type: 'OrderStatusChanged',
  eventId: '3f6c1d2e-8a4b-4c5d-9e6f-7a8b9c0d1e2f',
  occurredAt: '2026-12-08T04:30:00.000Z',
  orderId: '0c9f4a52-1b7e-4d3a-8f6e-2a1b3c4d5e6f',
  stallId: '11111111-1111-4111-8111-111111111111',
  checkoutId: null,
  previousStatus: null,
  newStatus: 'PENDING_PAYMENT',
} as const;

describe('OrderStatusChanged', () => {
  it('accepts a newly placed order (no previous status, no checkout)', () => {
    expect(OrderStatusChangedSchema.parse(placed)).toEqual(placed);
  });

  it('accepts a status change for an order in a checkout', () => {
    const event = {
      ...placed,
      checkoutId: '22222222-2222-4222-8222-222222222222',
      previousStatus: 'RECEIVED',
      newStatus: 'PREPARING',
    };
    expect(OrderStatusChangedSchema.parse(event)).toEqual(event);
  });

  it('requires checkoutId to be sent, even when it is null', () => {
    const { checkoutId, ...withoutCheckout } = placed;
    expect(OrderStatusChangedSchema.safeParse(withoutCheckout).success).toBe(false);
  });

  it('rejects a status that does not exist', () => {
    expect(OrderStatusChangedSchema.safeParse({ ...placed, newStatus: 'EATEN' }).success).toBe(
      false,
    );
  });

  it('is picked out of the event union by its type', () => {
    expect(StallCallEventSchema.parse(placed).type).toBe('OrderStatusChanged');
  });
});

const paid = {
  type: 'PaymentSucceeded',
  eventId: '4a7d2e3f-9b5c-4d6e-8f7a-8b9c0d1e2f3a',
  occurredAt: '2026-12-08T04:31:00.000Z',
  checkoutId: '22222222-2222-4222-8222-222222222222',
  paymentId: 'mock_5b8e3f4a-0c6d-4e7f-9a8b-9c0d1e2f3a4b',
  amountCents: 2050,
  currency: 'SGD',
} as const;

describe('payment events', () => {
  it('accepts a successful payment for a checkout', () => {
    expect(PaymentSucceededSchema.parse(paid)).toEqual(paid);
    expect(StallCallEventSchema.parse(paid).type).toBe('PaymentSucceeded');
  });

  it('accepts a declined payment with a reason', () => {
    const declined = { ...paid, type: 'PaymentFailed', reason: 'Card declined' };
    expect(PaymentFailedSchema.parse(declined)).toEqual(declined);
  });

  it('requires a reason when a payment fails', () => {
    expect(PaymentFailedSchema.safeParse({ ...paid, type: 'PaymentFailed' }).success).toBe(false);
  });

  it('names the checkout, not an order', () => {
    const { checkoutId, ...withoutCheckout } = paid;
    expect(PaymentSucceededSchema.safeParse(withoutCheckout).success).toBe(false);
  });

  it('only charges positive whole cents in SGD', () => {
    for (const bad of [{ amountCents: 0 }, { amountCents: 20.5 }, { currency: 'USD' }]) {
      expect(PaymentSucceededSchema.safeParse({ ...paid, ...bad }).success).toBe(false);
    }
  });
});

describe('RefundRequested', () => {
  const refund = {
    type: 'RefundRequested',
    eventId: '6f1c2a4e-0000-4000-8000-0000000000e1',
    occurredAt: '2026-12-10T04:00:00.000Z',
    orderId: 'order-1',
    checkoutId: 'checkout-1',
    amountCents: 650,
    currency: 'SGD',
    reason: 'Cancelled by the stall',
  };

  it('is one of the StallCall events', () => {
    expect(StallCallEventSchema.parse(refund).type).toBe('RefundRequested');
  });

  it('refuses a refund of nothing, or with no reason', () => {
    expect(StallCallEventSchema.safeParse({ ...refund, amountCents: 0 }).success).toBe(false);
    expect(StallCallEventSchema.safeParse({ ...refund, reason: '' }).success).toBe(false);
  });
});

describe('RefundSucceeded', () => {
  it('is one of the StallCall events', () => {
    const refunded = {
      type: 'RefundSucceeded',
      eventId: '6f1c2a4e-0000-4000-8000-0000000000e2',
      occurredAt: '2026-12-10T04:00:01.000Z',
      refundId: 'refund-1',
      orderId: 'order-1',
      checkoutId: 'checkout-1',
      paymentId: 'payment-1',
      amountCents: 650,
      currency: 'SGD',
    };
    expect(StallCallEventSchema.parse(refunded).type).toBe('RefundSucceeded');
    expect(StallCallEventSchema.safeParse({ ...refunded, paymentId: '' }).success).toBe(false);
  });
});
