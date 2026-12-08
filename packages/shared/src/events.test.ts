import { describe, expect, it } from 'vitest';
import { OrderStatusChangedSchema, StallCallEventSchema } from './events.js';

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
